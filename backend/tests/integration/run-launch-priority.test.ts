import connection from "app/queue/redis";
import { RECHECK_PRIORITY } from "jobs/run-launch";
import { Job, Queue, Worker } from "bullmq";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// A disposable queue, processed by hand, shows on real Redis and BullMQ
// scripts what jobs/run-launch relies on (#1006): a job that set its own
// priority while active and was moved back to delayed keeps that priority
// once due, so a newly added job without one runs before it.
const queue = new Queue("run_launch_priority_test", { connection });
const worker = new Worker("run_launch_priority_test", null, {
  connection,
  autorun: false,
});
const token = "run-launch-priority-test";

// takes the next job as a worker does, promoting the delayed jobs due
async function next(): Promise<Job> {
  return (await worker.getNextJob(token)) as Job;
}

beforeAll(async () => {
  await queue.waitUntilReady();
  await worker.waitUntilReady();
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await worker.close();
  await queue.close();
});

describe("run_launch re-check priority", () => {
  it("runs a new job before a re-check that was due earlier", async () => {
    await queue.add("default", { launch: "waiting" });
    const recheck = await next();
    await recheck.changePriority({ priority: RECHECK_PRIORITY });
    await recheck.moveToDelayed(Date.now(), token);
    await recheck.promote();
    expect(await recheck.getState()).toBe("prioritized");
    await queue.add("default", { launch: "new" });

    const first = await next();
    await first.moveToCompleted(null, token, false);
    const second = await next();
    await second.moveToCompleted(null, token, false);

    expect(first.data).toEqual({ launch: "new" });
    expect(second.data).toEqual({ launch: "waiting" });
  });
});
