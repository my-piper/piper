import { mongo } from "app/mongo";
import { JobsQueue } from "core-kit/packages/queue";
import redis from "core-kit/packages/redis";
import { queuesRunning, readiness } from "packages/health";
import { mongoCheck } from "packages/health/mongo";
import { redisCheck } from "packages/health/redis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

class Payload {}

describe("health probes", () => {
  beforeAll(async () => {
    await mongo.connect();
  });

  afterAll(async () => {
    await mongo.close();
  });

  it("is ready when the real Mongo and Redis answer", async () => {
    const probes = { ready: [mongoCheck, redisCheck] };

    const report = await readiness(probes);

    expect(report).toEqual({
      status: "ok",
      checks: { shutdown: "ok", mongo: "ok", redis: "ok" },
    });
    expect(redis.isReady).toBe(true);
  });

  it("is alive while a queue's BullMQ worker runs, and not once it closes", async () => {
    const queue = new JobsQueue("health_probe_test", Payload);
    queue.process(async () => undefined);
    const probes = { live: [queuesRunning(() => [queue])] };

    const running = await readiness(probes);
    await queue.close();
    const closed = await readiness(probes);

    expect(running.checks.queues).toBe("ok");
    expect(closed.checks.queues).toBe("fail");
  });
});
