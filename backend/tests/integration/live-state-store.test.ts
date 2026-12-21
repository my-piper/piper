import redis from "app/redis";
import { LaunchLiveState } from "packages/launches/live-state/live-state";
import { redisStore } from "packages/launches/live-state/redis-store";
import type { Command } from "packages/launches/live-state/store";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { launchFixture } from "../fixtures/launch";

// every command the live state can send, on keys under `prefix`
function batch(prefix: string): Command[] {
  const key = (name: string) => `${prefix}:${name}`;
  return [
    { op: "set", key: key("s"), value: "1", ttl: 60 },
    { op: "set", key: key("s"), value: "2", nx: true },
    { op: "set", key: key("s"), value: "3", keepTtl: true },
    { op: "get", key: key("s") },
    { op: "setUnless", key: key("u"), value: "v", ttl: 60, unless: key("s") },
    { op: "replace", key: key("s"), from: "3", value: "4", ttl: 60 },
    { op: "exists", key: key("s") },
    { op: "expire", key: key("s"), ttl: 30 },
    { op: "sAdd", key: key("set"), member: "a" },
    { op: "sIsMember", key: key("set"), member: "a" },
    { op: "sMembers", key: key("set") },
    { op: "sRem", key: key("set"), member: "a" },
    { op: "rPush", key: key("list"), values: ["a", "b"] },
    { op: "lPush", key: key("list"), values: ["c"] },
    { op: "lRange", key: key("list"), start: 0, stop: -1 },
    { op: "lTrim", key: key("list"), start: 0, stop: 1 },
    { op: "lRem", key: key("list"), value: "a" },
    { op: "lPos", key: key("list"), value: "c" },
    { op: "lPos", key: key("list"), value: "a" },
    { op: "incrBy", key: key("n"), by: 2 },
    { op: "hSetNX", key: key("h"), field: "f", value: "1" },
    { op: "hIncrBy", key: key("h"), field: "g", by: 3 },
    { op: "hSet", key: key("h"), fields: { x: "1", y: "2" } },
    { op: "hGet", key: key("h"), field: "y" },
    { op: "hGet", key: key("h"), field: "none" },
    { op: "hGet", key: key("absent"), field: "y" },
    { op: "hDel", key: key("h"), field: "x" },
    { op: "hGetAll", key: key("h") },
    { op: "zAdd", key: key("z"), member: "m", score: 2 },
    { op: "zRem", key: key("z"), member: "n" },
    { op: "zScore", key: key("z"), member: "m" },
    { op: "zScore", key: key("z"), member: "n" },
    { op: "zRangeWithScores", key: key("z") },
    { op: "delUnless", key: key("u"), unless: key("none") },
    { op: "delIf", key: key("n"), value: "2" },
    { op: "del", key: key("s") },
  ];
}

beforeEach(async () => {
  await redis.flushDb();
});

afterAll(async () => {
  await redis.flushDb();
  await redis.quit();
});

describe("a guarded batch on Redis", () => {
  it("replies as the same batch without a guard", async () => {
    await redis.set("lock", "run-1");

    const plain = await redisStore.exec(batch("plain"));
    const guarded = await redisStore.execIf(
      [{ key: "lock", value: "run-1" }],
      batch("guarded")
    );

    expect(guarded).toEqual(plain);
  });

  it.each([
    {
      guard: { key: "lock", value: "run-1" },
      held: "run-2",
      hold: () => redis.set("lock", "run-2"),
    },
    {
      guard: { key: "lock", value: "run-1" },
      held: null,
      hold: async () => null,
    },
    {
      guard: { key: "lock", value: null },
      held: "run-2",
      hold: () => redis.set("lock", "run-2"),
    },
  ])("writes nothing while the lock holds $held", async ({ guard, hold }) => {
    await hold();

    const replies = await redisStore.execIf([guard], batch("refused"));

    expect(replies).toBeNull();
    expect(await redis.keys("refused:*")).toEqual([]);
  });

  it("runs with no guard value while the key is absent", async () => {
    const replies = await redisStore.execIf(
      [{ key: "lock", value: null }],
      [{ op: "set", key: "a", value: "1" }]
    );

    expect(replies).toEqual(["OK"]);
    expect(await redis.get("a")).toBe("1");
  });
});

describe("the outcome of a run on Redis", () => {
  const launch = launchFixture();
  const state = new LaunchLiveState(redisStore);

  beforeEach(async () => {
    await state.create(launch, []);
    await state.nodeStarted(launch._id, "echo_node", "run-1");
  });

  it("drops the completion of a run that lost the lock", async () => {
    await state.nodeStopped(launch._id, "echo_node", "run-1");
    await state.nodeStarted(launch._id, "echo_node", "run-2");

    const { applied } = await state.nodeCompleted(
      launch,
      "echo_node",
      { processed: true, flows: [{ node: "sink_node", flow: "result_flow" }] },
      "run-1"
    );

    expect(applied).toBe(false);
    expect(await state.status(launch._id, "echo_node")).toEqual({
      state: "running",
    });
    expect(await state.isProcessed(launch._id, "echo_node")).toBe(false);
    expect(await state.isFlowDone(launch._id, "sink_node", "result_flow")).toBe(
      false
    );
  });

  it("applies the completion of the run that holds the lock", async () => {
    const { applied } = await state.nodeCompleted(
      launch,
      "echo_node",
      { processed: true },
      "run-1"
    );

    expect(applied).toBe(true);
    expect(await state.status(launch._id, "echo_node")).toEqual({
      state: "done",
    });
    expect(await state.isProcessed(launch._id, "echo_node")).toBe(true);
  });

  it("drops a failure with no owner while a run holds the lock", async () => {
    const applied = await state.nodeFailed(
      launch._id,
      "echo_node",
      "broken",
      { outcome: "fatal" },
      null
    );

    expect(applied).toBe(false);
    expect(await state.errors(launch._id)).toEqual([]);
  });

  it("drops the failure of a released run once a later run took the node", async () => {
    await state.nodeStopped(launch._id, "echo_node", "run-1");
    await state.nodeStarted(launch._id, "echo_node", "run-2");
    await state.nodeCompleted(
      launch,
      "echo_node",
      { processed: true },
      "run-2"
    );
    await state.nodeStopped(launch._id, "echo_node", "run-2");

    const applied = await state.nodeFailed(
      launch._id,
      "echo_node",
      "stale",
      { outcome: "fatal" },
      { released: "run-1" }
    );

    expect(applied).toBe(false);
    expect(await state.status(launch._id, "echo_node")).toEqual({
      state: "done",
    });
    expect(await state.errors(launch._id)).toEqual([]);
  });

  it("applies the failure of a released run that was the last", async () => {
    await state.nodeStopped(launch._id, "echo_node", "run-1");

    const applied = await state.nodeFailed(
      launch._id,
      "echo_node",
      "broken",
      { outcome: "fatal" },
      { released: "run-1" }
    );

    expect(applied).toBe(true);
    expect(await state.errors(launch._id)).toEqual(["broken"]);
  });

  it("queues a dropped launch in its scope again once, and an ended one never", async () => {
    const scope = launch.scope;
    await state.leaveScope(scope.id, launch._id);
    await state.interrupt("ended", "caller_ended");

    const first = await state.rejoinScope(launch._id, scope);
    const second = await state.rejoinScope(launch._id, scope);
    const ended = await state.rejoinScope("ended", scope);

    expect([first, second, ended]).toEqual([true, false, false]);
    expect(await redis.lRange(scope.id, 0, -1)).toEqual([launch._id]);
  });

  it("keeps a started launch in its scope without a heartbeat", async () => {
    const started = Object.assign(launchFixture(), {
      _id: "started",
      startedAt: new Date(),
    });
    await state.create(started, []);
    await redis.del("launch:started:heartbeat");

    const queue = await state.scopeQueue(started.scope.id, 10);

    expect(queue.live).toContain("started");
    expect(queue.dropped).toEqual({ ended: 0, lapsed: 0 });
  });

  it("keeps the first cause of a launch interrupted twice", async () => {
    await state.interrupt(launch._id, "caller_ended");

    await state.interrupt(launch._id, "user");

    expect(await state.interruptCause(launch._id)).toBe("caller_ended");
    expect((await state.activity([launch._id])).get(launch._id)).toMatchObject({
      interrupted: true,
      interruptCause: "caller_ended",
    });
  });

  it("keeps a stopped node stopped when the lock holder completes", async () => {
    await state.interrupt(launch._id, "user");

    const { applied } = await state.nodeCompleted(
      launch,
      "echo_node",
      { processed: true },
      "run-1"
    );

    expect(applied).toBe(true);
    expect(await state.status(launch._id, "echo_node")).toEqual({
      state: "stopped",
    });
  });
});
