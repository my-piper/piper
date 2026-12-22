import connection from "app/queue/redis";
import { queues } from "app/queues";
import {
  launchesInQueue,
  queuedLaunches,
} from "packages/monitoring/queue-inspection";
import { Queue, Worker } from "bullmq";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// A disposable queue, processed by hand, shows on real Redis and BullMQ
// scripts which jobs keep a started Launch out of the stall gauges (#1053).
const name = "queued_launches_test";
const queue = new Queue(name, { connection });
const worker = new Worker(name, null, { connection, autorun: false });
const token = "queued-launches-test";

beforeAll(async () => {
  await queue.waitUntilReady();
  await worker.waitUntilReady();
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await worker.close();
  await queue.close();
});

describe("launches with a job left in a queue", () => {
  it("finds the jobs that will still run, not the ended ones", async () => {
    await queue.add("default", { launch: "completed" });
    const completed = await worker.getNextJob(token);
    await completed.moveToCompleted(null, token, false);
    await queue.add("default", { launch: "failed" });
    const failed = await worker.getNextJob(token);
    await failed.moveToFailed(new Error("failed"), token, false);
    await queue.add("default", { launch: "active" });
    await worker.getNextJob(token);
    await queue.add("default", { launch: "waiting" });
    await queue.add("default", { launch: "prioritized" }, { priority: 1 });
    await queue.add("default", { launch: "delayed" }, { delay: 60_000 });

    const launches = await launchesInQueue(queue);
    await queue.pause();
    const paused = await launchesInQueue(queue);

    const left = ["active", "delayed", "prioritized", "waiting"];
    expect([...launches].sort()).toEqual(left);
    expect([...paused].sort()).toEqual(left);
  });

  it("tells nothing past the limit", async () => {
    const atLimit = await launchesInQueue(queue, 4);
    const pastLimit = await launchesInQueue(queue, 3);

    expect(atLimit?.size).toBe(4);
    expect(pastLimit).toBeNull();
  });
});

describe("launches with a job left in any node queue", () => {
  it("joins the four node queues, and tells nothing when one is past the limit", async () => {
    const { rapid, regular, deferred, protracted } = queues.nodes.process;
    const jobs = await Promise.all([
      rapid.plan({ launch: "in-rapid", node: "a" }),
      regular.plan({ launch: "in-regular", node: "a" }),
      deferred.plan({ launch: "in-deferred", node: "a" }),
      protracted.plan({ launch: "in-protracted", node: "a" }),
      protracted.plan({ launch: "in-protracted", node: "b" }),
    ]);

    const launches = await queuedLaunches();
    const pastLimit = await queuedLaunches(1);
    await Promise.all(jobs.map((job) => job.remove()));

    expect([...launches]).toEqual(
      expect.arrayContaining([
        "in-rapid",
        "in-regular",
        "in-deferred",
        "in-protracted",
      ])
    );
    expect(pastLimit).toBeNull();
  });
});
