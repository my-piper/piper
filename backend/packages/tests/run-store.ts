import mongo from "app/mongo";
import { draftTarget } from "models/test-run";

// What other packages do to stored Test Runs. It imports no package, so the
// packages the Test Runs service itself uses (Deploy Drafts) can call it.

/** Deletes every Test Run of a Project that is being deleted. */
export async function deleteProjectTestRuns(project: string) {
  await mongo.testRuns.deleteMany({ project });
}

/**
 * Deletes the Test Runs made against a Project's Deploy Draft, as discarding
 * or publishing the Draft does (ADR 0040). A run still running is deleted
 * too: its Launches end on their own and find no case to judge.
 */
export async function deleteDraftTestRuns(project: string, draftId: string) {
  await mongo.testRuns.deleteMany({ project, target: draftTarget(draftId) });
}

type RunRow = { _id: string; full?: boolean; status: string };

/**
 * The runs of one target, newest first, that keeping `keep` of them deletes:
 * those beyond the newest `keep`, except a run in progress and the newest
 * full run that ended without being stopped, the verdict the publish gate
 * reads once no later run is in progress (ADR 0040).
 */
function beyond(runs: RunRow[], keep: number): string[] {
  // a run in progress may still be stopped: the verdict is an ended one
  const verdict = runs.find(
    ({ full, status }) => full && status !== "stopped" && status !== "running"
  );
  return runs
    .slice(keep)
    .filter(({ _id, status }) => _id !== verdict?._id && status !== "running")
    .map(({ _id }) => _id);
}

/** Deletes the Test Runs of a target that keeping `keep` of them drops. */
export async function pruneTargetTestRuns(
  project: string,
  target: string,
  keep: number
) {
  const runs = await mongo.testRuns
    .find<RunRow>(
      { project, target },
      { projection: { _id: 1, full: 1, status: 1 } }
    )
    .sort({ _id: -1 })
    .toArray();
  const ids = beyond(runs, keep);
  if (ids.length > 0) {
    await mongo.testRuns.deleteMany({
      _id: { $in: ids },
      status: { $ne: "running" },
    });
  }
}

/** The Test Runs, of every Project and target, that keeping `keep` drops. */
async function runsBeyond(keep: number): Promise<string[]> {
  const targets = await mongo.testRuns
    .aggregate<{ runs: RunRow[] }>([
      { $sort: { _id: -1 } },
      {
        $group: {
          _id: { project: "$project", target: "$target" },
          runs: { $push: { _id: "$_id", full: "$full", status: "$status" } },
        },
      },
      // a target with no more runs than are kept loses none
      { $match: { [`runs.${keep}`]: { $exists: true } } },
    ])
    .toArray();
  return targets.flatMap(({ runs }) => beyond(runs, keep));
}

/** How many Test Runs keeping `keep` per target would delete now. */
export async function countTestRunsBeyond(keep: number): Promise<number> {
  return (await runsBeyond(keep)).length;
}

/**
 * Deletes, for every target of every Project, the Test Runs beyond its
 * newest `keep`, as lowering the setting does; answers how many.
 */
export async function pruneTestRunsBeyond(keep: number): Promise<number> {
  const ids = await runsBeyond(keep);
  if (ids.length === 0) {
    return 0;
  }
  const { deletedCount } = await mongo.testRuns.deleteMany({
    _id: { $in: ids },
    status: { $ne: "running" },
  });
  return deletedCount;
}
