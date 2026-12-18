import {
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { launchFixture } from "../../fixtures/launch";
import { RunScope } from "models/run-scope";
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
  vi.advanceTimersByTime(31_000);
  for (const { id, live } of launches) {
    if (live) {
      await liveState.beat(id);
    }
  }
}

function scope(maxConcurrent: number) {
  return new RunScope({ id: SCOPE, activated: true, maxConcurrent });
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
      wait: [6000, 8000],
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
      wait: [6000, 8000],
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
      wait: [10000, 10000],
    },
  ])("$name waits $wait ms", async ({ maxConcurrent, queue, launch, wait }) => {
    await queued(queue);

    const turn = await turnInScope(launch, scope(maxConcurrent));

    expect([turn >= wait[0], turn <= wait[1]]).toEqual([true, true]);
  });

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
    expect(await liveState.scopeQueue(SCOPE, 10)).toEqual({
      waiting: 2,
      live: ["a", "b"],
    });
  });

  it("takes its place in an empty scope before it starts", async () => {
    const rejoined = vi.spyOn(workerMetrics, "observeScopeRejoined");

    const turn = await turnInScope("b", scope(1));

    expect(turn).toBe(0);
    expect(await liveState.scopeQueue(SCOPE, 10)).toEqual({
      waiting: 1,
      live: ["b"],
    });
    expect(rejoined).toHaveBeenCalledExactlyOnceWith(SCOPE);
  });

  it("queues a launch the scope dropped again at its end, once", async () => {
    const rejoined = vi.spyOn(workerMetrics, "observeScopeRejoined");
    await queued([{ id: "a", live: true }]);

    await turnInScope("b", scope(1));
    await turnInScope("b", scope(1));

    expect(await liveState.scopeQueue(SCOPE, 10)).toEqual({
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

      expect(await liveState.scopeQueue(SCOPE, 10)).toEqual({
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

    expect(await liveState.scopeQueue(SCOPE, 10)).toEqual({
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

    expect(await liveState.scopeQueue(SCOPE, 10)).toEqual({
      waiting: 1,
      live: ["b"],
    });
  });
});
