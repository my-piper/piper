import { LaunchLiveState } from "packages/launches/live-state/live-state";
import {
  ACTIVE_SCOPES,
  LAUNCH_WAITING_HEARTBEAT_EXPIRED,
  launchExpired,
  RUNNING_LAUNCHES,
  RUNNING_LAUNCHES_INFO,
  SCOPES_MAX_CONCURRENT,
  UNSTARTED_LAUNCHES,
  UNSTARTED_UNSCOPED_LAUNCHES,
} from "packages/launches/live-state/keys";
import { MemoryStore } from "packages/launches/live-state/memory-store";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";

const SCOPE = "scope_test";

let store: MemoryStore;
let state: LaunchLiveState;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  store = new MemoryStore();
  state = new LaunchLiveState(store);
});

// a launch of the fixture pipeline; scoped ones start once their turn comes
function launchOf(id: string, { scoped = true, started = !scoped } = {}) {
  const launch = launchFixture();
  launch._id = id;
  launch.launchedAt = new Date();
  if (!scoped) {
    launch.scope = undefined;
  }
  if (started) {
    launch.startedAt = new Date();
  }
  return launch;
}

describe("the index of running Launches", () => {
  it("indexes a launch that starts on creation, with its labels", async () => {
    const launch = launchOf("a", { scoped: false });

    await state.create(launch, []);

    expect(await state.running()).toEqual([
      {
        launch: "a",
        startedAt: EXECUTION_TIME.getTime(),
        activeUntil: null,
        heartbeat: false,
        project: "project-test",
        projectTitle: "Test project",
        pipeline: "Contract pipeline",
      },
    ]);
  });

  it("indexes a scoped launch only once it starts", async () => {
    const launch = launchOf("a");
    await state.create(launch, []);
    const before = await state.running();
    vi.advanceTimersByTime(60_000);
    launch.startedAt = new Date();

    await state.started(launch);

    expect(before).toEqual([]);
    expect(await state.running()).toMatchObject([
      { launch: "a", startedAt: EXECUTION_TIME.getTime() + 60_000 },
    ]);
  });

  it("lists running launches oldest first with their signs of activity", async () => {
    await state.create(launchOf("a", { scoped: false }), []);
    vi.advanceTimersByTime(1000);
    await state.create(launchOf("b", { scoped: false }), []);

    await state.beat("b");

    expect(await state.running()).toMatchObject([
      { launch: "a", activeUntil: null, heartbeat: false },
      {
        launch: "b",
        activeUntil: EXECUTION_TIME.getTime() + 1000 + 30_000,
        heartbeat: true,
      },
    ]);
  });

  it.each([
    {
      name: "its run is recorded",
      finish: (s: LaunchLiveState) => s.markRunRecorded("a", "done"),
    },
    {
      name: "it is interrupted",
      finish: (s: LaunchLiveState) => s.interrupt("a", "user"),
    },
  ])("drops a launch when $name", async ({ finish }) => {
    await state.create(launchOf("a", { scoped: false }), []);

    await finish(state);

    expect(await state.running()).toEqual([]);
    expect(store.keys()).not.toContain(RUNNING_LAUNCHES);
    expect(store.keys()).not.toContain(RUNNING_LAUNCHES_INFO);
  });

  it("drops a launch that a late start indexed after it was interrupted", async () => {
    const launch = launchOf("a");
    await state.create(launch, []);
    await state.interrupt("a", "user");
    launch.startedAt = new Date();
    await state.started(launch);

    const running = await state.running();

    expect(running).toEqual([]);
    expect(store.keys()).not.toContain(RUNNING_LAUNCHES);
  });

  it("drops a launch whose state expired while reading", async () => {
    await state.create(launchOf("a", { scoped: false }), []);
    vi.advanceTimersByTime(launchExpired() * 1000);
    await state.create(launchOf("b", { scoped: false }), []);

    const running = await state.running();

    expect(running.map(({ launch }) => launch)).toEqual(["b"]);
    expect(store.keys()).toContain(RUNNING_LAUNCHES);
    await state.markRunRecorded("b", "done");
    expect(store.keys()).not.toContain(RUNNING_LAUNCHES);
    expect(store.keys()).not.toContain(RUNNING_LAUNCHES_INFO);
  });
});

describe("the set of active scopes", () => {
  it("has a scope with its limit and its waiting launch once a launch joins it", async () => {
    await state.create(launchOf("a"), []);

    expect(await state.activeScopes()).toEqual([
      { scope: SCOPE, maxConcurrent: 1, waiting: 1, launches: ["a"] },
    ]);
  });

  it("counts the live launches of a scope that have not started", async () => {
    const running = launchOf("a");
    await state.create(running, []);
    running.startedAt = new Date();
    await state.started(running);
    await state.create(launchOf("b"), []);
    await state.create(launchOf("c"), []);
    await state.create(launchOf("d"), []);
    // the heartbeats they joined with lapse; d stays dead
    vi.advanceTimersByTime(LAUNCH_WAITING_HEARTBEAT_EXPIRED * 1000);

    await Promise.all(["a", "b", "c"].map((id) => state.beat(id)));

    expect(await state.activeScopes()).toEqual([
      {
        scope: SCOPE,
        maxConcurrent: 1,
        waiting: 2,
        launches: ["a", "b", "c", "d"],
      },
    ]);
  });

  it("leaves out the limit of an unlimited scope", async () => {
    const launch = launchOf("a");
    launch.scope.maxConcurrent = 0;

    await state.create(launch, []);

    expect(await state.activeScopes()).toEqual([
      { scope: SCOPE, maxConcurrent: null, waiting: 1, launches: ["a"] },
    ]);
  });

  it("drops a scope with its limit when its last launch leaves it", async () => {
    await state.create(launchOf("a"), []);
    await state.leaveScope(SCOPE, "a");

    const keys = store.keys();

    expect(keys).not.toContain(ACTIVE_SCOPES);
    expect(keys).not.toContain(SCOPES_MAX_CONCURRENT);
  });

  it("drops a scope when its last launch leaves it", async () => {
    await state.create(launchOf("a"), []);
    await state.create(launchOf("b"), []);
    await state.leaveScope(SCOPE, "a");
    const left = await state.activeScopes();

    await state.leaveScope(SCOPE, "b");

    expect(left.map(({ scope }) => scope)).toEqual([SCOPE]);
    expect(await state.activeScopes()).toEqual([]);
  });

  it("drops a scope whose launches all died", async () => {
    await state.create(launchOf("a"), []);
    await state.create(launchOf("b"), []);
    vi.advanceTimersByTime(LAUNCH_WAITING_HEARTBEAT_EXPIRED * 1000);

    await state.scopeQueue(SCOPE, 10);

    expect(await state.activeScopes()).toEqual([]);
  });

  it("marks a scope again while a launch waits in it", async () => {
    await state.create(launchOf("a"), []);
    await state.create(launchOf("b"), []);
    vi.advanceTimersByTime(LAUNCH_WAITING_HEARTBEAT_EXPIRED * 1000);
    await state.beat("b");
    // a race between leaving and joining unmarked the scope
    await store.exec([{ op: "sRem", key: ACTIVE_SCOPES, member: SCOPE }]);

    await state.scopeQueue(SCOPE, 10);

    expect(await state.activeScopes()).toEqual([
      { scope: SCOPE, maxConcurrent: 1, waiting: 1, launches: ["b"] },
    ]);
  });
});

describe("a scope's limit", () => {
  // a launch of the scope, launched with this limit
  function limited(id: string, maxConcurrent: number) {
    const launch = launchOf(id);
    launch.scope.maxConcurrent = maxConcurrent;
    return launch;
  }

  it("is the one its newest launch set", async () => {
    await state.create(limited("a", 1), []);
    await state.create(limited("b", 3), []);
    const raised = await state.scopeLimit(SCOPE);

    await state.create(limited("c", 2), []);

    expect(raised).toBe(3);
    expect(await state.scopeLimit(SCOPE)).toBe(2);
    expect((await state.activeScopes())[0].maxConcurrent).toBe(2);
  });

  it("is answered by a new launch as it was before and as it set it", async () => {
    const first = await state.create(limited("a", 1), []);

    const second = await state.create(limited("b", 4), []);

    expect(first).toEqual({ from: null, to: 1 });
    expect(second).toEqual({ from: 1, to: 4 });
    expect(await state.create(launchOf("c", { scoped: false }), [])).toBe(null);
  });

  it("is never set by a look at the scope or a launch joining it again", async () => {
    await state.create(limited("a", 1), []);
    await state.create(limited("b", 3), []);
    vi.advanceTimersByTime(LAUNCH_WAITING_HEARTBEAT_EXPIRED * 1000);
    await state.beat("b");
    await state.scopeQueue(SCOPE, 10);

    await state.rejoinScope("a", limited("a", 7).scope);

    expect(await state.scopeLimit(SCOPE)).toBe(3);
  });

  it.each([
    { kind: "a Draft test", calledVia: "draft" as const },
    { kind: "the Launch of a Test Case", calledVia: "test" as const },
  ])("is never set by $kind", async ({ calledVia }) => {
    await state.create(limited("a", 1), []);
    const launch = limited("b", 5);
    launch.calledVia = calledVia;

    const change = await state.create(launch, []);

    expect(change).toBeNull();
    expect(await state.scopeLimit(SCOPE)).toBe(1);
  });

  it("is kept as 0 when unlimited", async () => {
    await state.create(limited("a", 0), []);

    const [limits] = await store.exec([
      { op: "hGetAll", key: SCOPES_MAX_CONCURRENT },
    ]);

    expect(limits).toEqual({ [SCOPE]: "0" });
    expect(await state.scopeLimit(SCOPE)).toBe(0);
  });

  it("is unknown once its scope emptied", async () => {
    await state.create(limited("a", 2), []);

    await state.leaveScope(SCOPE, "a");

    expect(await state.scopeLimit(SCOPE)).toBeNull();
  });
});

describe("the index of launches that have not started a node", () => {
  it("indexes a scoped launch with its launch time", async () => {
    await state.create(launchOf("a"), []);

    expect(await state.unstarted()).toEqual([
      { launch: "a", launchedAt: EXECUTION_TIME.getTime(), scoped: true },
    ]);
  });

  it("indexes a launch without a scope apart, until its first node starts", async () => {
    await state.create(launchOf("a", { scoped: false }), []);
    const kicked = await state.unstarted();

    await state.nodeStarted("a", "echo_node", "owner");

    expect(kicked).toEqual([
      { launch: "a", launchedAt: EXECUTION_TIME.getTime(), scoped: false },
    ]);
    expect(await state.unstarted()).toEqual([]);
    expect(store.keys()).not.toContain(UNSTARTED_UNSCOPED_LAUNCHES);
  });

  it("drops an interrupted or archived launch without a scope", async () => {
    const archived = launchOf("b", { scoped: false });
    await state.create(launchOf("a", { scoped: false }), []);
    await state.create(archived, []);

    await state.interrupt("a", "user");
    await state.archived(archived);

    expect(await state.unstarted()).toEqual([]);
  });

  it("drops a launch without a scope that is over while reading", async () => {
    await state.create(launchOf("a", { scoped: false }), []);
    await state.markRunRecorded("a", "error");

    await state.unstarted();

    expect(store.keys()).not.toContain(UNSTARTED_UNSCOPED_LAUNCHES);
  });

  it("keeps a launch that started until its first node starts", async () => {
    const launch = launchOf("a");
    await state.create(launch, []);
    launch.startedAt = new Date();
    await state.started(launch);
    const kicked = await state.unstarted();

    await state.nodeStarted("a", "echo_node", "owner");

    expect(kicked.map(({ launch }) => launch)).toEqual(["a"]);
    expect(await state.unstarted()).toEqual([]);
    expect(store.keys()).not.toContain(UNSTARTED_LAUNCHES);
  });

  it("drops an interrupted launch", async () => {
    await state.create(launchOf("a"), []);

    await state.interrupt("a", "user");

    expect(await state.unstarted()).toEqual([]);
  });

  it("drops an archived launch", async () => {
    const launch = launchOf("a");
    await state.create(launch, []);

    await state.archived(launch);

    expect(await state.unstarted()).toEqual([]);
  });

  it("drops a launch that is over while reading", async () => {
    await state.create(launchOf("a"), []);
    await state.create(launchOf("b"), []);
    await state.markRunRecorded("a", "error");

    const unstarted = await state.unstarted();

    expect(unstarted.map(({ launch }) => launch)).toEqual(["b"]);
    await state.markRunRecorded("b", "error");
    await state.unstarted();
    expect(store.keys()).not.toContain(UNSTARTED_LAUNCHES);
  });

  it("keeps a launch its scope dropped as lapsed, for the time it was launched", async () => {
    await state.create(launchOf("a"), []);
    vi.advanceTimersByTime(30_000);
    await state.scopeQueue(SCOPE, 10);

    await state.rejoinScope("a", launchOf("a").scope);

    expect(await state.unstarted()).toEqual([
      { launch: "a", launchedAt: EXECUTION_TIME.getTime(), scoped: true },
    ]);
  });
});
