import connection from "app/queue/redis";
import { measureQueue } from "packages/monitoring/queue-gauges";
import { inspectQueue } from "packages/monitoring/queue-inspection";
import { Job, Queue, Worker } from "bullmq";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// A disposable queue, processed by hand, shows on real Redis and BullMQ
// scripts what piper_queue_oldest_waiting_seconds relies on (#1032): a job
// moved back to delayed and promoted keeps its first `timestamp` and its
// `delay` is reset to 0, so only `processedOn` tells when it came back.
const name = "queue_oldest_waiting_test";
const queue = new Queue(name, { connection });
const worker = new Worker(name, null, { connection, autorun: false });
const token = "queue-oldest-waiting-test";

beforeAll(async () => {
  await queue.waitUntilReady();
  await worker.waitUntilReady();
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await worker.close();
  await queue.close();
});

describe("oldest waiting job", () => {
  it("counts a job moved to delayed and promoted from its last attempt", async () => {
    await queue.add("default", {}, { timestamp: Date.now() - 3_600_000 });
    const held = (await worker.getNextJob(token)) as Job;
    await held.moveToDelayed(Date.now() + 60_000, token);
    await held.promote();

    const gauges = await measureQueue(
      inspectQueue(name, 1, { max: 5, duration: 10_000 }),
      Date.now()
    );

    expect(await held.getState()).toBe("waiting");
    expect(gauges.oldestWaitingSeconds).toBeLessThan(60);
  });
});
