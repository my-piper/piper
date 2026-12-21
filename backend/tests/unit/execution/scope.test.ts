import {
  doubles,
  liveState,
  liveStore,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { launchFixture } from "../../fixtures/launch";
import { RunScope } from "models/run-scope";
import {
  LAUNCH,
  LAUNCH_WAITING_HEARTBEAT_EXPIRED,
} from "packages/launches/live-state/keys";
import { leaveScope, turnInScope } from "packages/launches/scope";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SCOPE = "scope-test";

// queues these launches in the scope, each with the heartbeat it joins with;
// the dead ones' heartbeats then lapse while the live ones keep beating
async function queued(launches: { id: string; live: boolean }[]) {
  for (const { id } of launches) {
    const launch = launchFixture();
    launch._id = id;
    await liveState.create(launch, []);
  }
  vi.advanceTimersByTime(LAUNCH_WAITING_HEARTBEAT_EXPIRED * 1000 + 1000);
  for (const { id, live } of launches) {
    if (live) {
      await liveState.beat(id);
    }
  }
}

// starts these launches, queued in the scope with their heartbeats; their
// heartbeats then lapse, as while their Nodes wait
async function started(ids: string[]) {
  for (const id of ids) {
    const launch = launchFixture();
    launch._id = id;
    await liveState.create(launch, []);
    launch.startedAt = new Date();
    await liveState.started(launch);
  }
  vi.advanceTimersByTime(10 * 60_000);
}

// a launch whose scope dropped it, or that never took its place in it
async function outside(id: string) {
  const launch = launchFixture();
  launch._id = id;
  launch.scope = new RunScope({
    id: SCOPE,
    activated: false,
    maxConcurrent: 1,
  });
  await liveState.create(launch, []);
}

function scope(maxConcurrent: number) {
  return new RunScope({ id: SCOPE, activated: true, maxConcurrent });
}

// the run_launch job of a waiting launch, as a freed slot finds it
function runJob() {
  return { changePriority: vi.fn(), promote: vi.fn() };
}

// a launch of the scope that leaves it
function leaving(id: string, maxConcurrent: number) {
  const launch = launchFixture();
  launch._id = id;
  launch.scope = scope(maxConcurrent);
  return launch;
}

beforeEach(() => {
  resetExecutionDoubles();
  vi.useFakeTimers();
});

describe("a launch's turn in its scope", () => {
  it.each([
    {
      name: "an unlimited scope",
      maxConcurrent: 0,
      queue: [],
      launch: "b",
      wait: [0, 0],
    },
    {
      name: "an empty scope",
      maxConcurrent: 1,
      queue: [],
      launch: "b",
      wait: [0, 0],
    },
    {
      name: "a place within the limit",
      maxConcurrent: 2,
      queue: [
        { id: "a", live: true },
        { id: "b", live: true },
      ],
      launch: "b",
      wait: [0, 0],
    },
    {
      name: "a place past the limit",
      maxConcurrent: 1,
      queue: [
        { id: "a", live: true },
        { id: "b", live: true },
      ],
      launch: "b",
      wait: [60_000, 65_000],
    },
    {
      name: "a place behind a dead launch",
      maxConcurrent: 1,
      queue: [
        { id: "a", live: false },
        { id: "b", live: true },
      ],
      launch: "b",
      wait: [0, 0],
    },
    {
      name: "a place the scope dropped",
      maxConcurrent: 1,
      queue: [{ id: "a", live: true }],
      launch: "b",
      wait: [60_000, 65_000],
    },
    {
      name: "a place past the part of the scope read",
      maxConcurrent: 1,
      queue: [
        { id: "a", live: true },
        { id: "b", live: true },
        { id: "c", live: true },
        { id: "d", live: true },
      ],
      launch: "d",
      wait: [60_000, 65_000],
    },
  ])("$name waits $wait ms", async ({ maxConcurrent, queue, launch, wait }) => {
    await queued(queue);

    const turn = await turnInScope(launch, scope(maxConcurrent));

    expect([turn >= wait[0], turn <= wait[1]]).toEqual([true, true]);
  });

  it.each([
    {
      name: "a place past the limit",
      queue: ["a", "b"],
      launch: "b",
      wait: [6000, 8000],
    },
    {
      name: "a place the scope dropped",
      queue: ["a"],
      launch: "b",
      wait: [6000, 8000],
    },
    {
      name: "a place past the part of the scope read",
      queue: ["a", "b", "c", "d"],
      launch: "d",
      wait: [10000, 10000],
    },
  ])(
    "$name waits $wait ms for a job no freed slot can wake",
    async ({ queue, launch, wait }) => {
      await queued(queue.map((id) => ({ id, live: true })));

      const turn = await turnInScope(launch, scope(1), { wakeable: false });

      expect([turn >= wait[0], turn <= wait[1]]).toEqual([true, true]);
    }
  );

  it("keeps a launch that joined in its place before its own job beats", async () => {
    // b's run_launch job has not run yet when a's looks at the scope
    const a = launchFixture();
    a._id = "a";
    const b = launchFixture();
    b._id = "b";
    await liveState.create(a, []);
    await liveState.create(b, []);
    await liveState.beat("a");

    await turnInScope("a", scope(50));
    const turn = await turnInScope("b", scope(50));

    expect(turn).toBe(0);
    expect(await liveState.scopeQueue(SCOPE, 10)).toMatchObject({
      waiting: 2,
      live: ["a", "b"],
    });
  });

  it("takes its place in an empty scope before it starts", async () => {
    const rejoined = vi.spyOn(workerMetrics, "observeScopeRejoined");
    await outside("b");

    const turn = await turnInScope("b", scope(1));

    expect(turn).toBe(0);
    expect(await liveState.scopeQueue(SCOPE, 10)).toMatchObject({
      waiting: 1,
      live: ["b"],
    });
    expect(rejoined).toHaveBeenCalledExactlyOnceWith(SCOPE);
  });

  it("queues a launch the scope dropped again at its end, once", async () => {
    const rejoined = vi.spyOn(workerMetrics, "observeScopeRejoined");
    await queued([{ id: "a", live: true }]);
    await outside("b");

    await turnInScope("b", scope(1));
    await turnInScope("b", scope(1));

    expect(await liveState.scopeQueue(SCOPE, 10)).toMatchObject({
      waiting: 2,
      live: ["a", "b"],
    });
    expect(rejoined).toHaveBeenCalledExactlyOnceWith(SCOPE);
  });

  it.each([
    {
      name: "interrupted",
      end: (id: string) => liveState.interrupt(id, "caller_ended"),
    },
    {
      name: "recorded",
      end: (id: string) => liveState.markRunRecorded(id, "error"),
    },
  ])(
    "does not queue a dropped launch again once it is $name",
    async ({ end }) => {
      const rejoined = vi.spyOn(workerMetrics, "observeScopeRejoined");
      await queued([{ id: "a", live: true }]);
      await end("b");

      await turnInScope("b", scope(1));

      expect(await liveState.scopeQueue(SCOPE, 10)).toMatchObject({
        waiting: 1,
        live: ["a"],
      });
      expect(rejoined).not.toHaveBeenCalled();
    }
  );

  it("leaves a launch queued past the part of the scope read in its place", async () => {
    const rejoined = vi.spyOn(workerMetrics, "observeScopeRejoined");
    await queued(["a", "b", "c", "d"].map((id) => ({ id, live: true })));

    await turnInScope("d", scope(1));

    expect(await liveState.scopeQueue(SCOPE, 10)).toMatchObject({
      waiting: 4,
      live: ["a", "b", "c", "d"],
    });
    expect(rejoined).not.toHaveBeenCalled();
  });

  it("gives the place of a launch that leaves its scope to the next one", async () => {
    await queued([
      { id: "a", live: true },
      { id: "b", live: true },
    ]);
    const leaving = launchFixture();
    leaving._id = "a";

    await leaveScope(leaving);

    expect(await liveState.scopeQueue(SCOPE, 10)).toMatchObject({
      waiting: 1,
      live: ["b"],
    });
  });
});

describe("a started launch's place in its scope", () => {
  it("keeps it while no Node of it runs, however long", async () => {
    await started(["a"]);
    await queued([{ id: "b", live: true }]);

    const turn = await turnInScope("b", scope(1));

    expect(turn).toBeGreaterThan(0);
    expect(await liveState.scopeQueue(SCOPE, 10)).toEqual({
      waiting: 2,
      live: ["a", "b"],
      unstarted: new Set(["b"]),
      dropped: { ended: 0, lapsed: 0 },
    });
  });

  it.each([
    {
      name: "interrupted",
      end: (id: string) => liveState.interrupt(id, "caller_ended"),
    },
    {
      name: "recorded",
      end: (id: string) => liveState.markRunRecorded(id, "error"),
    },
    {
      name: "expired",
      end: (id: string) => liveStore.exec([{ op: "del", key: LAUNCH(id) }]),
    },
  ])("gives it up once it is $name without leaving", async ({ end }) => {
    const dropped = vi.spyOn(workerMetrics, "observeScopeDropped");
    await started(["a"]);
    await queued([{ id: "b", live: true }]);
    await end("a");

    const turn = await turnInScope("b", scope(1));

    expect(turn).toBe(0);
    expect(dropped).toHaveBeenCalledExactlyOnceWith("ended", 1);
  });

  it("still drops a launch that lost its heartbeat before it started", async () => {
    const dropped = vi.spyOn(workerMetrics, "observeScopeDropped");
    await queued([
      { id: "a", live: false },
      { id: "b", live: true },
    ]);

    await turnInScope("b", scope(1));

    expect(await liveState.scopeQueue(SCOPE, 10)).toEqual({
      waiting: 1,
      live: ["b"],
      unstarted: new Set(["b"]),
      dropped: { ended: 0, lapsed: 0 },
    });
    expect(dropped).toHaveBeenCalledExactlyOnceWith("lapsed", 1);
  });
});

describe("a freed slot in a scope", () => {
  it("wakes the waiting launch whose turn came", async () => {
    await started(["a"]);
    await queued([
      { id: "b", live: true },
      { id: "c", live: true },
    ]);
    const job = runJob();
    doubles.runJob.mockResolvedValue(job);

    await leaveScope(leaving("a", 1));

    expect(doubles.runJob).toHaveBeenCalledExactlyOnceWith("run-b");
    expect(job.changePriority).toHaveBeenCalledExactlyOnceWith({ priority: 0 });
    expect(job.promote).toHaveBeenCalledOnce();
    expect(job.changePriority.mock.invocationCallOrder[0]).toBeLessThan(
      job.promote.mock.invocationCallOrder[0]
    );
    expect(await liveState.takeWake("b")).toBe(true);
    expect(await liveState.takeWake("c")).toBe(false);
  });

  it("wakes only launches within the limit that have not started", async () => {
    await started(["a", "b"]);
    await queued([
      { id: "c", live: true },
      { id: "d", live: true },
    ]);

    await leaveScope(leaving("a", 2));

    expect(doubles.runJob).toHaveBeenCalledExactlyOnceWith("run-c");
  });

  it("marks a launch whose job is not delayed, without failing", async () => {
    await started(["a"]);
    await queued([{ id: "b", live: true }]);
    const job = runJob();
    job.promote.mockRejectedValue(new Error("Job is not in the delayed state"));
    doubles.runJob.mockResolvedValue(job);

    await leaveScope(leaving("a", 1));

    expect(await liveState.takeWake("b")).toBe(true);
    expect(await liveState.scopeQueue(SCOPE, 10)).toMatchObject({
      live: ["b"],
    });
  });

  it("leaves its scope even when the wake fails", async () => {
    await started(["a"]);
    await queued([{ id: "b", live: true }]);
    doubles.runJob.mockRejectedValue(new Error("connection lost"));

    await leaveScope(leaving("a", 1));

    expect(await liveState.scopeQueue(SCOPE, 10)).toMatchObject({
      waiting: 1,
      live: ["b"],
    });
  });

  it("wakes nothing in an unlimited scope", async () => {
    await queued([
      { id: "a", live: true },
      { id: "b", live: true },
    ]);

    await leaveScope(leaving("a", 0));

    expect(doubles.runJob).not.toHaveBeenCalled();
  });

  it("is found by a launch whose read drops an ended one, which wakes the others", async () => {
    await started(["a"]);
    await queued([
      { id: "b", live: true },
      { id: "c", live: true },
    ]);
    await liveState.interrupt("a", "caller_ended");

    const turn = await turnInScope("c", scope(1));

    expect(turn).toBeGreaterThan(0);
    expect(doubles.runJob).toHaveBeenCalledExactlyOnceWith("run-b");
    expect(await liveState.takeWake("b")).toBe(true);
  });

  it("does not wake the launch that reads its own turn", async () => {
    await started(["a"]);
    await queued([{ id: "b", live: true }]);
    await liveState.interrupt("a", "caller_ended");

    const turn = await turnInScope("b", scope(1));

    expect(turn).toBe(0);
    expect(doubles.runJob).not.toHaveBeenCalled();
  });
});
