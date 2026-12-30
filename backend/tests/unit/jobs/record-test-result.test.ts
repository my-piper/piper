import {
  jobDoubles,
  liveState,
  resetJobDoubles,
  runJob,
} from "../../helpers/job-boundaries";
import { launchFixture } from "../../fixtures/launch";
import { storeTestRuns } from "../../helpers/test-run-store";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

let launch: ReturnType<typeof launchFixture>;

beforeAll(async () => {
  // bound as workers.ts binds it
  const { queues } = await import("app/queues");
  const { recordTestResultJob } = await import("jobs/record-test-result");
  queues.launches.testResult.process(recordTestResultJob);
});

beforeEach(async () => {
  resetJobDoubles();
  launch = launchFixture();
  await liveState.create(launch, []);
});

function runOfLaunch() {
  return {
    _id: "test-run",
    project: "project-test",
    target: "canvas",
    status: "running",
    startedAt: new Date("2026-01-02T03:04:05.000Z"),
    outputTypes: { result: "json" },
    results: [
      {
        case: "case-a",
        launch: launch._id,
        status: "running",
        checks: [{ output: "result", kind: "produced" }],
      },
    ],
  };
}

describe("record test result job", () => {
  it("judges the Checks on the outputs of the ended launch", async () => {
    const runs = storeTestRuns(jobDoubles.mongo.testRuns, runOfLaunch());

    await runJob("record_test_result", { launch: launch._id, status: "done" });

    expect(runs.get("test-run")).toMatchObject({
      status: "failed",
      results: [
        {
          status: "failed",
          checkResults: [{ output: "result", passed: false }],
        },
      ],
    });
  });

  it.each([
    { attemptsMade: 3, left: "another attempt", status: "running" },
    { attemptsMade: 4, left: "no attempt", status: "failed" },
  ])(
    "leaves a case $status whose result can't be read with $left left",
    async ({ attemptsMade, status }) => {
      const { recordTestResultJob } = await import("jobs/record-test-result");
      const run = runOfLaunch();
      run.results[0].launch = "launch-gone";
      const runs = storeTestRuns(jobDoubles.mongo.testRuns, run);
      const job = { attemptsMade, opts: { attempts: 5 } } as never;

      const recording = recordTestResultJob(
        { launch: "launch-gone", status: "done" },
        job
      ).catch(() => "thrown");

      expect(await recording).toBe(status === "running" ? "thrown" : undefined);
      expect(runs.get("test-run").results[0].status).toBe(status);
    }
  );
});
