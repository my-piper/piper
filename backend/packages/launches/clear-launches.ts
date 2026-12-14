import mongo from "app/mongo";
import { ENDED_STATUSES } from "models/launch-run";
import { liveState } from "./live-state";

const BATCH = 500;

/**
 * Deletes the Launches launched before a date that can no longer change, with
 * their artefacts and archived Nodes, and answers how many Launches went:
 * those that ended, and those whose live state is gone without an end (they
 * can never end). A Launch still live in Redis stays, however old it is.
 */
export async function clearLaunches(before: Date): Promise<number> {
  const ended = await clearWhere(
    { status: { $in: ENDED_STATUSES }, launchedAt: { $lt: before } },
    async (ids) => ids
  );
  // only an ended Launch stores a status (recordLaunchRun)
  const abandoned = await clearWhere(
    { status: null, launchedAt: { $lt: before } },
    gone
  );
  return ended + abandoned;
}

// both filters are served by the status_launched index
async function clearWhere(
  filter: object,
  deletable: (ids: string[]) => Promise<string[]>
): Promise<number> {
  const cursor = mongo.launches.find<{ _id: string }>(filter, {
    projection: { _id: 1 },
    batchSize: BATCH,
  });
  let deleted = 0;
  let ids: string[] = [];
  for await (const { _id } of cursor) {
    ids.push(_id);
    if (ids.length === BATCH) {
      deleted += await remove(await deletable(ids));
      ids = [];
    }
  }
  return deleted + (await remove(await deletable(ids)));
}

// those without live state, as resolveLaunchStatuses tells an expired Launch
async function gone(ids: string[]): Promise<string[]> {
  const activity = await liveState.activity(ids);
  return ids.filter((id) => {
    const { recorded, interrupted, activeUntil, live } = activity.get(id);
    return !recorded && !interrupted && activeUntil === null && !live;
  });
}

// artefacts and Nodes first: a failure in between leaves the Launch to find
// again
async function remove(ids: string[]): Promise<number> {
  if (ids.length === 0) {
    return 0;
  }
  await mongo.launchArtefacts.deleteMany({ launch: { $in: ids } });
  await mongo.launchNodes.deleteMany({ launch: { $in: ids } });
  const { deletedCount } = await mongo.launches.deleteMany({
    _id: { $in: ids },
  });
  return deletedCount;
}
