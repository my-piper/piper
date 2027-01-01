import {
  history,
  jobDoubles,
  liveState,
  liveStore,
  resetJobDoubles,
  runJob,
} from "../../helpers/job-boundaries";
import { launchFixture } from "../../fixtures/launch";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

let launch: ReturnType<typeof launchFixture>;
let errors: string[];

beforeAll(async () => {
  // bound as worker.ts binds it
  const { queues } = await import("app/queues");
  const { setLaunchErrors } = await import("jobs/set-launch-errors");
  queues.launches.errors.set.process(setLaunchErrors);
});

beforeEach(() => {
  resetJobDoubles();
  launch = launchFixture();
  history.seed({ _id: launch._id });
  errors = ["first failure", "second"];
});

// stores the launch as the test changed it, with its errors, then runs the job
async function run(queue: string, payload: object) {
  await liveState.create(launch, []);
  for (const error of errors) {
    await liveState.nodeFailed(
      launch._id,
      "echo_node",
      error,
      { outcome: "exhausted" },
      null
    );
  }
  return runJob(queue, payload);
}

describe("set launch errors job", () => {
  it("copies the Redis error list, signed, into the update and notifies the launcher", async () => {
    await run("set_launch_errors", { launch: launch._id });

    expect(history.stored()).toEqual([
      {
        _id: launch._id,
        errors: ["first failure", "second"],
        failures: [
          {
            node: "echo_node",
            message: "first failure",
            kind: "app",
            signature: "first failure",
          },
          {
            node: "echo_node",
            message: "second",
            kind: "app",
            signature: "second",
          },
        ],
      },
    ]);
    expect(jobDoubles.notify).toHaveBeenCalledExactlyOnceWith(
      "user:user-test",
      "set_errors",
      { launch: launch._id, errors: ["first failure", "second"] }
    );
  });

  it("leaves other stored launches as they are", async () => {
    history.seed({ _id: "other-launch" });

    await run("set_launch_errors", { launch: launch._id });

    expect(await history.read("other-launch")).toEqual({ _id: "other-launch" });
  });

  it("stores an empty list when Redis has no errors", async () => {
    errors = [];

    await run("set_launch_errors", { launch: launch._id });

    expect(history.stored()).toEqual([
      { _id: launch._id, errors: [], failures: [] },
    ]);
  });

  it("skips notification for a launch without a launcher", async () => {
    launch.launchedBy = undefined;

    await run("set_launch_errors", { launch: launch._id });

    expect(history.stored()[0].errors).toEqual(errors);
    expect(jobDoubles.notify).not.toHaveBeenCalled();
  });

  it("ignores a launch that is no longer in Redis", async () => {
    const read = vi.spyOn(liveStore, "exec");

    await runJob("set_launch_errors", { launch: "missing-launch" });

    expect(read).toHaveBeenCalledOnce();
    expect(history.stored()).toEqual([{ _id: launch._id }]);
  });
});
