import {
  jobDoubles,
  liveState,
  resetJobDoubles,
} from "../../helpers/job-boundaries";
import { launchFixture } from "../../fixtures/launch";
import { Job } from "app/queue";
import { runLaunch } from "jobs/run-launch";
import { RunLaunchJob } from "models/run-launch";
import { RunLaunchJobResult } from "types/launch";
import { beforeEach, describe, expect, it, vi } from "vitest";

let launch: ReturnType<typeof launchFixture>;

// a run_launch job that may be put back to wait
function job() {
  return { token: "token", moveToDelayed: vi.fn() } as unknown as Job;
}

function runJob() {
  return new RunLaunchJob({ launch: launch._id, scope: launch.scope });
}

beforeEach(async () => {
  resetJobDoubles();
  launch = launchFixture();
  await liveState.create(launch, []);
});

describe("run launch job", () => {
  it("starts a launch whose turn in its scope has come", async () => {
    const result = await runLaunch(runJob(), job());

    expect(result).toBe(RunLaunchJobResult.RUN_LAUNCH);
    expect((await liveState.get(launch._id)).startedAt).toBeInstanceOf(Date);
    expect(jobDoubles.plans.get("process_rapid_nodes")).toHaveBeenCalledOnce();
  });

  it("leaves a launch that has started already", async () => {
    launch.startedAt = new Date();
    await liveState.started(launch);
    await liveState.leaveScope(launch.scope.id, launch._id);

    const result = await runLaunch(runJob(), job());

    expect(result).toBe(RunLaunchJobResult.LAUNCH_STARTED);
    expect(await liveState.scopeQueue(launch.scope.id, 10)).toMatchObject({
      waiting: 0,
      live: [],
    });
    expect(jobDoubles.plans.get("process_rapid_nodes")).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "an interrupted launch",
      end: () => liveState.interrupt(launch._id, "caller_ended"),
    },
    {
      name: "a launch whose run was recorded",
      end: () => liveState.markRunRecorded(launch._id, "error"),
    },
  ])("stops waiting for $name without starting it", async ({ end }) => {
    await end();
    await liveState.leaveScope(launch.scope.id, launch._id);
    const waiting = job();

    const result = await runLaunch(runJob(), waiting);

    expect(result).toBe(RunLaunchJobResult.LAUNCH_ENDED);
    expect(waiting.moveToDelayed).not.toHaveBeenCalled();
    expect((await liveState.get(launch._id)).startedAt).toBeUndefined();
    expect(await liveState.scopeQueue(launch.scope.id, 10)).toMatchObject({
      waiting: 0,
      live: [],
    });
    expect(jobDoubles.plans.get("process_rapid_nodes")).not.toHaveBeenCalled();
  });
});
