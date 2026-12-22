import type {
  ActiveScope,
  RunningLaunch,
  UnstartedLaunch,
} from "packages/launches/live-state/live-state";
import {
  LaunchSource,
  measureLaunches,
  QueuedLaunches,
} from "packages/monitoring/launch-gauges";
import { LaunchLiveState } from "packages/launches/live-state/live-state";
import { LAUNCH_WAITING_HEARTBEAT_EXPIRED } from "packages/launches/live-state/keys";
import { MemoryStore } from "packages/launches/live-state/memory-store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";

const NOW = Date.parse("2026-11-30T12:00:00Z");

function running(defs: Partial<RunningLaunch>): RunningLaunch {
  return {
    launch: "launch",
    startedAt: NOW,
    activeUntil: NOW,
    heartbeat: true,
    project: "project-a",
    projectTitle: "en=Project A;de=Projekt A",
    pipeline: "Pipeline",
    ...defs,
  };
}

function source(
  launches: RunningLaunch[],
  scopes: ActiveScope[] = [],
  unstarted: UnstartedLaunch[] = []
): LaunchSource {
  return {
    running: async () => launches,
    activeScopes: async () => scopes,
    unstarted: async () => unstarted,
  };
}

function scope(defs: Partial<ActiveScope>): ActiveScope {
  return {
    scope: "scope-a",
    maxConcurrent: 2,
    waiting: 0,
    launches: [],
    ...defs,
  };
}

// launched `ago` ms before NOW, no Node started yet
function unstarted(
  launch: string,
  ago: number,
  { scoped = true } = {}
): UnstartedLaunch {
  return { launch, launchedAt: NOW - ago, scoped };
}

// the Launches with a job left in a node queue; null when it can't be told
function queued(...launches: string[]): QueuedLaunches {
  return async () => new Set(launches);
}

async function stalledIn(
  scopes: ActiveScope[],
  launches: RunningLaunch[],
  late: UnstartedLaunch[],
  queuedLaunches = queued()
): Promise<number[]> {
  const gauges = await measureLaunches(
    source(launches, scopes, late),
    queuedLaunches,
    NOW
  );
  return gauges.scopes.map(({ stalled }) => stalled);
}

describe("launch gauges", () => {
  it("reports nothing running when the index is empty", async () => {
    const gauges = await measureLaunches(source([]), queued(), NOW);

    expect(gauges).toEqual({
      running: 0,
      byPipeline: [],
      stalled: 0,
      oldestRunningSeconds: 0,
      scopes: [],
      unscopedStalled: 0,
      scopeUnlisted: 0,
    });
  });

  it("counts the running launches per pipeline and the rest as stalled", async () => {
    const launches = [
      running({ launch: "a" }),
      running({ launch: "b" }),
      running({ launch: "c", pipeline: "Other" }),
      running({ launch: "d", project: "project-b", projectTitle: null }),
      running({ launch: "e", activeUntil: NOW - 300_001, heartbeat: false }),
    ];

    const gauges = await measureLaunches(source(launches), queued(), NOW);

    expect(gauges.running).toBe(4);
    expect(gauges.stalled).toBe(1);
    expect(gauges.byPipeline).toEqual([
      {
        project: "project-a",
        projectTitle: "Project A",
        pipeline: "Pipeline",
        running: 2,
      },
      {
        project: "project-a",
        projectTitle: "Project A",
        pipeline: "Other",
        running: 1,
      },
      {
        project: "project-b",
        projectTitle: "",
        pipeline: "Pipeline",
        running: 1,
      },
    ]);
  });

  it("reports the age of the oldest running launch, not of a stalled one", async () => {
    const launches = [
      running({
        launch: "stalled",
        startedAt: NOW - 3_600_000,
        activeUntil: NOW - 600_000,
      }),
      running({ launch: "a", startedAt: NOW - 90_500 }),
      running({ launch: "b", startedAt: NOW - 1000 }),
    ];

    const gauges = await measureLaunches(source(launches), queued(), NOW);

    expect(gauges.oldestRunningSeconds).toBe(90.5);
  });

  it("passes the active scopes on", async () => {
    const scopes = [scope({ waiting: 5, launches: ["a"] })];

    const gauges = await measureLaunches(source([], scopes), queued(), NOW);

    expect(gauges.scopes).toEqual([
      { scope: "scope-a", maxConcurrent: 2, waiting: 5, stalled: 0 },
    ]);
  });
});

describe("launches stalled at their start in a scope", () => {
  it("counts a launch waiting past 30 s in a scope with a free slot", async () => {
    const scopes = [scope({ launches: ["a", "b"] })];

    const stalled = await stalledIn(
      scopes,
      [running({ launch: "a" })],
      [unstarted("b", 30_001)]
    );

    expect(stalled).toEqual([1]);
  });

  it("does not count a launch waiting in a full scope", async () => {
    const scopes = [scope({ launches: ["a", "b", "c"] })];

    const stalled = await stalledIn(
      scopes,
      [running({ launch: "a" }), running({ launch: "b" })],
      [unstarted("c", 120_000)]
    );

    expect(stalled).toEqual([0]);
  });

  it("counts a full scope's slot taken by a stalled launch as taken", async () => {
    const scopes = [scope({ maxConcurrent: 1, launches: ["a", "b"] })];
    const gone = running({ launch: "a", activeUntil: 0, heartbeat: false });

    const stalled = await stalledIn(scopes, [gone], [unstarted("b", 120_000)]);

    expect(stalled).toEqual([0]);
  });

  it("counts a launch waiting in a scope with no limit", async () => {
    const scopes = [scope({ maxConcurrent: null, launches: ["a"] })];

    const stalled = await stalledIn(scopes, [], [unstarted("a", 60_000)]);

    expect(stalled).toEqual([1]);
  });

  it("counts a launch that started past 30 s ago with no node started, even in a full scope", async () => {
    const scopes = [scope({ maxConcurrent: 1, launches: ["a"] })];

    const stalled = await stalledIn(
      scopes,
      [running({ launch: "a" })],
      [unstarted("a", 60_000)]
    );

    expect(stalled).toEqual([1]);
  });

  it("does not count a launch a node of which started", async () => {
    const scopes = [scope({ launches: ["a"] })];

    const stalled = await stalledIn(scopes, [running({ launch: "a" })], []);

    expect(stalled).toEqual([0]);
  });

  it("does not count a launch within 30 s of its launch", async () => {
    const scopes = [scope({ launches: ["a"] })];

    const stalled = await stalledIn(scopes, [], [unstarted("a", 30_000)]);

    expect(stalled).toEqual([0]);
  });

  it("does not count an unstarted launch outside the scope's list", async () => {
    const scopes = [scope({ launches: ["a"] })];

    const stalled = await stalledIn(scopes, [], [unstarted("b", 60_000)]);

    expect(stalled).toEqual([0]);
  });
});

describe("started launches whose first job is left in a node queue", () => {
  const scopes = [scope({ maxConcurrent: 1, launches: ["a"] })];

  it("counts a launch whose job is missing, not one whose job is queued", async () => {
    const both = [scope({ launches: ["a", "b"] })];
    const launches = [running({ launch: "a" }), running({ launch: "b" })];
    const late = [unstarted("a", 60_000), unstarted("b", 60_000)];

    const some = await stalledIn(both, launches, late, queued("a"));
    const none = await stalledIn(both, launches, late, queued("a", "b"));

    expect(some).toEqual([1]);
    expect(none).toEqual([0]);
  });

  it("counts a launch without a scope only when its job is missing", async () => {
    const late = [
      unstarted("a", 60_000, { scoped: false }),
      unstarted("b", 60_000, { scoped: false }),
    ];

    const gauges = await measureLaunches(
      source([], [], late),
      queued("a"),
      NOW
    );

    expect(gauges.unscopedStalled).toBe(1);
  });

  it("counts only the waiting launches when the queues are too long to read", async () => {
    const two = [...scopes, scope({ scope: "scope-b", launches: ["b"] })];
    const late = [
      unstarted("a", 60_000),
      unstarted("b", 60_000),
      unstarted("c", 60_000, { scoped: false }),
    ];

    const gauges = await measureLaunches(
      source([running({ launch: "a" })], two, late),
      async () => null,
      NOW
    );

    expect(gauges.scopes.map(({ stalled }) => stalled)).toEqual([0, 1]);
    expect(gauges.unscopedStalled).toBe(0);
  });

  it("does not count a launch a node of which started while the queues were read", async () => {
    let late = [unstarted("a", 60_000)];
    const launches: LaunchSource = {
      ...source([running({ launch: "a" })], scopes),
      unstarted: async () => late,
    };

    const gauges = await measureLaunches(
      launches,
      async () => {
        late = [];
        return new Set();
      },
      NOW
    );

    expect(gauges.scopes.map(({ stalled }) => stalled)).toEqual([0]);
  });

  it("does not read the queues when no started launch is late", async () => {
    const read = vi.fn(queued());
    const waiting = [scope({ launches: ["a", "b"] })];
    const late = [unstarted("a", 60_000), unstarted("b", 1_000)];

    await stalledIn(waiting, [running({ launch: "b" })], late, read);

    expect(read).not.toHaveBeenCalled();
  });
});

describe("launches without a scope stalled at their start", () => {
  it("counts a launch with no node started past 30 s after its launch", async () => {
    const late = [
      unstarted("a", 30_001, { scoped: false }),
      unstarted("b", 120_000, { scoped: false }),
    ];

    const gauges = await measureLaunches(
      source([running({ launch: "a" })], [], late),
      queued(),
      NOW
    );

    expect(gauges.unscopedStalled).toBe(2);
  });

  it("does not count a launch within 30 s of its launch", async () => {
    const late = [unstarted("a", 30_000, { scoped: false })];

    const gauges = await measureLaunches(source([], [], late), queued(), NOW);

    expect(gauges.unscopedStalled).toBe(0);
  });

  it("keeps scoped launches out, and unscoped ones out of the scopes", async () => {
    const scopes = [scope({ maxConcurrent: null, launches: ["a", "b"] })];
    const late = [
      unstarted("a", 60_000),
      unstarted("b", 60_000, { scoped: false }),
    ];

    const gauges = await measureLaunches(
      source([], scopes, late),
      queued(),
      NOW
    );

    expect(gauges.unscopedStalled).toBe(1);
    expect(gauges.scopes.map(({ stalled }) => stalled)).toEqual([1]);
  });
});

describe("scoped launches stalled at their start in no scope's list", () => {
  it("counts a launch past 30 s after its launch that no scope lists", async () => {
    const scopes = [scope({ launches: ["a"] })];
    const late = [unstarted("a", 60_000), unstarted("b", 60_000)];

    const gauges = await measureLaunches(
      source([], scopes, late),
      queued(),
      NOW
    );

    expect(gauges.scopeUnlisted).toBe(1);
  });

  it("counts a launch whose scope emptied and left the active scopes", async () => {
    const late = [unstarted("a", 60_000)];

    const gauges = await measureLaunches(source([], [], late), queued(), NOW);

    expect(gauges.scopeUnlisted).toBe(1);
  });

  it("does not count a launch another scope lists", async () => {
    const scopes = [
      scope({ scope: "scope-a", launches: ["a"] }),
      scope({ scope: "scope-b", launches: ["b"] }),
    ];
    const late = [unstarted("b", 60_000)];

    const gauges = await measureLaunches(
      source([], scopes, late),
      queued(),
      NOW
    );

    expect(gauges.scopeUnlisted).toBe(0);
  });

  it("does not count a launch within 30 s of its launch", async () => {
    const late = [unstarted("a", 30_000)];

    const gauges = await measureLaunches(source([], [], late), queued(), NOW);

    expect(gauges.scopeUnlisted).toBe(0);
  });

  it("does not count a launch without a scope", async () => {
    const late = [unstarted("a", 60_000, { scoped: false })];

    const gauges = await measureLaunches(source([], [], late), queued(), NOW);

    expect(gauges.scopeUnlisted).toBe(0);
  });
});

describe("a launch its scope dropped, read from the live state", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  async function dropped() {
    vi.useFakeTimers();
    vi.setSystemTime(EXECUTION_TIME);
    const state = new LaunchLiveState(new MemoryStore());
    const launch = launchFixture();
    launch._id = "a";
    launch.launchedAt = new Date();
    await state.create(launch, []);
    vi.advanceTimersByTime(LAUNCH_WAITING_HEARTBEAT_EXPIRED * 1000 + 1);
    await state.scopeQueue(launch.scope.id, 10);
    return { state, launch };
  }

  it("counts it until it joins its scope again", async () => {
    const { state } = await dropped();

    const gauges = await measureLaunches(state, queued(), Date.now());

    expect(gauges.scopeUnlisted).toBe(1);
    expect(gauges.scopes.every(({ stalled }) => stalled === 0)).toBe(true);
  });

  it("does not count it once it joined again", async () => {
    const { state, launch } = await dropped();

    await state.rejoinScope("a", launch.scope);

    const gauges = await measureLaunches(state, queued(), Date.now());

    expect(gauges.scopeUnlisted).toBe(0);
  });
});
