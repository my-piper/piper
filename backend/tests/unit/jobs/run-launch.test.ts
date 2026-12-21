import {
  jobDoubles,
  liveState,
  resetJobDoubles,
} from "../../helpers/job-boundaries";
import { launchFixture } from "../../fixtures/launch";
import { DelayedError, Job } from "app/queue";
import { RECHECK_PRIORITY, runLaunch } from "jobs/run-launch";
import { RunLaunchJob } from "models/run-launch";
import { RunLaunchJobResult } from "types/launch";
import { beforeEach, describe, expect, it, vi } from "vitest";

let launch: ReturnType<typeof launchFixture>;

// a run_launch job that may be put back to wait; its id is the one a Launch
// gets since ADR 0031 unless one planned before is given
function job(id = "run-launch-test") {
  return {
    id,
    token: "token",
    changePriority: vi.fn(),
    moveToDelayed: vi.fn(),
    promote: vi.fn(async () => undefined),
  } as unknown as Job;
}

// the time a job was moved back to delayed for, from now
function waitedFor(waiting: Job, now: number): number {
  return vi.mocked(waiting.moveToDelayed).mock.calls[0][0] - now;
}

// a Launch of the same scope that holds its only slot
async function launchAhead() {
  const ahead = launchFixture();
  ahead._id = "launch-ahead";
  await liveState.create(ahead, []);
}

function runJob() {
  return new RunLaunchJob({ launch: launch._id, scope: launch.scope });
}

beforeEach(async () => {
  resetJobDoubles();
  launch = launchFixture();
});

describe("run launch job, a launch waiting in its scope", () => {
  beforeEach(async () => {
    await launchAhead();
    await liveState.create(launch, []);
  });

  it("looks again by itself only after a minute", async () => {
    const waiting = job();
    const now = Date.now();

    await expect(runLaunch(runJob(), waiting)).rejects.toThrow(DelayedError);

    expect(waitedFor(waiting, now)).toBeGreaterThanOrEqual(60_000);
    expect(waitedFor(waiting, now)).toBeLessThanOrEqual(65_000 + 1000);
    expect(waiting.promote).not.toHaveBeenCalled();
  });

  it("keeps looking often with a job planned before ADR 0031", async () => {
    const waiting = job("17");
    const now = Date.now();

    await expect(runLaunch(runJob(), waiting)).rejects.toThrow(DelayedError);

    expect(waitedFor(waiting, now)).toBeLessThanOrEqual(8000 + 1000);
  });

  it("runs again at once, ahead of re-checks, when woken while it looked", async () => {
    const waiting = job();
    vi.mocked(waiting.moveToDelayed).mockImplementation(async () => {
      // the launch ahead leaves while this pass runs
      await liveState.wake(launch._id);
    });

    await expect(runLaunch(runJob(), waiting)).rejects.toThrow(DelayedError);

    expect(vi.mocked(waiting.changePriority).mock.calls.at(-1)).toEqual([
      { priority: 0 },
    ]);
    expect(waiting.promote).toHaveBeenCalledOnce();
    expect(await liveState.takeWake(launch._id)).toBe(false);
  });

  it("does not take a wake from before it looked for one during it", async () => {
    await liveState.wake(launch._id);
    const waiting = job();

    await expect(runLaunch(runJob(), waiting)).rejects.toThrow(DelayedError);

    expect(waiting.promote).not.toHaveBeenCalled();
  });

  it("ignores a wake with a job planned before ADR 0031", async () => {
    const waiting = job("17");
    vi.mocked(waiting.moveToDelayed).mockImplementation(async () => {
      await liveState.wake(launch._id);
    });

    await expect(runLaunch(runJob(), waiting)).rejects.toThrow(DelayedError);

    expect(waiting.promote).not.toHaveBeenCalled();
  });

  it("puts its re-check behind other launches' first passes", async () => {
    const waiting = job();

    await expect(runLaunch(runJob(), waiting)).rejects.toThrow(DelayedError);

    expect(waiting.changePriority).toHaveBeenCalledWith({
      priority: RECHECK_PRIORITY,
    });
    expect(
      vi.mocked(waiting.changePriority).mock.invocationCallOrder[0]
    ).toBeLessThan(
      vi.mocked(waiting.moveToDelayed).mock.invocationCallOrder[0]
    );
    expect((await liveState.get(launch._id)).startedAt).toBeUndefined();
  });
});

describe("run launch job", () => {
  beforeEach(async () => {
    await liveState.create(launch, []);
  });

  it("starts a launch whose turn in its scope has come", async () => {
    const result = await runLaunch(runJob(), job());

    expect(result).toBe(RunLaunchJobResult.RUN_LAUNCH);
    expect((await liveState.get(launch._id)).startedAt).toBeInstanceOf(Date);
    expect(jobDoubles.plans.get("process_rapid_nodes")).toHaveBeenCalledOnce();
  });

  it("stores the time a launch started on its stored launch", async () => {
    await runLaunch(runJob(), job());

    const { startedAt } = await liveState.get(launch._id);
    expect(jobDoubles.mongo.launches.updateOne).toHaveBeenCalledWith(
      { _id: launch._id },
      { $set: { startedAt } }
    );
  });

  it("leaves a launch unstarted when its start time cannot be stored", async () => {
    jobDoubles.mongo.launches.updateOne.mockRejectedValueOnce(
      new Error("mongo is down")
    );

    await expect(runLaunch(runJob(), job())).rejects.toThrow("mongo is down");

    expect((await liveState.get(launch._id)).startedAt).toBeUndefined();
    expect(jobDoubles.plans.get("process_rapid_nodes")).not.toHaveBeenCalled();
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
