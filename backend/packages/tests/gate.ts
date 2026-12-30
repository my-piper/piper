import mongo from "app/mongo";
import { DraftTests, NAMED_FAILED_CASES } from "models/test-gate";
import { draftTarget, TestRun } from "models/test-run";
import { toInstance } from "utils/transform";

// The publish gate (ADR 0040): what a Project's Test Cases say about one of
// its Deploy Drafts. It imports no package, so the Deploy module can ask it.

/** Whether the Project has Test Cases, so the way live is a tested Draft. */
export async function hasTestCases(project: string): Promise<boolean> {
  return (await mongo.testCases.countDocuments({ project }, { limit: 1 })) > 0;
}

type GatedDraft = { _id: string; draftedAt: Date };

/**
 * The test state of a Project's Draft, or null when the Project has no Test
 * Cases and so isn't gated. It reads the latest full Test Run on the Draft,
 * stopped ones aside: partial and stopped runs never count. That run passes
 * the Draft only when it was made on the Draft as saved now and no Test Case
 * was added or edited since it started; a deleted case changes nothing.
 */
export async function draftTests(
  project: string,
  draft: GatedDraft
): Promise<DraftTests | null> {
  if (!(await hasTestCases(project))) {
    return null;
  }

  const [found] = await mongo.testRuns
    .find(
      {
        project,
        target: draftTarget(draft._id),
        full: true,
        status: { $ne: "stopped" },
      },
      {
        projection: {
          outputTypes: 0,
          "results.inputs": 0,
          "results.checks": 0,
          "results.checkResults": 0,
        },
      }
    )
    .sort({ _id: -1 })
    .limit(1)
    .toArray();
  if (!found) {
    return new DraftTests({
      status: "not-run",
      reason: "The tests were not run on this draft",
    });
  }

  const run = toInstance(found as object, TestRun);
  const passed = run.results.filter(({ status }) => status === "passed");
  const of = {
    run: run._id,
    ranAt: run.startedAt,
    passed: passed.length,
    total: run.results.length,
  };
  if (
    new Date(run.draft?.draftedAt).getTime() !==
    new Date(draft.draftedAt).getTime()
  ) {
    return new DraftTests({
      ...of,
      status: "stale",
      reason: "The draft was saved again after its last test run",
    });
  }
  if (run.status === "running") {
    return new DraftTests({
      ...of,
      status: "running",
      reason: "The tests are running",
    });
  }
  const changed = await mongo.testCases.countDocuments(
    { project, updatedAt: { $gt: run.startedAt } },
    { limit: 1 }
  );
  if (changed > 0) {
    return new DraftTests({
      ...of,
      status: "stale",
      reason: "A test case was added or edited after the last test run",
    });
  }
  if (run.status !== "passed" || passed.length !== run.results.length) {
    const failed = run.results.filter(({ status }) => status !== "passed");
    return new DraftTests({
      ...of,
      status: "failed",
      reason:
        failed.length === 1
          ? "1 test case failed"
          : `${failed.length} test cases failed`,
      failed: failed.slice(0, NAMED_FAILED_CASES).map(({ name }) => name),
    });
  }
  return new DraftTests({ ...of, status: "passed" });
}
