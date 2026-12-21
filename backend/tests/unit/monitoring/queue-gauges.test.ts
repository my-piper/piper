import {
  InspectedQueue,
  measureQueue,
  QueueJob,
  waitingSince,
} from "packages/monitoring/queue-gauges";
import { describe, expect, it } from "vitest";

const NOW = Date.parse("2026-11-30T12:00:00Z");

function fakeQueue(
  active: QueueJob[],
  oldestWaiting: QueueJob | null = null
): InspectedQueue {
  return {
    name: "process_regular_nodes",
    concurrency: 40,
    limiter: { max: 1000, duration: 5000 },
    activeJobs: async () => active,
    oldestWaitingJob: async () => oldestWaiting,
  };
}

describe("queue gauges", () => {
  it("reports the configured concurrency, rate limit and active jobs", async () => {
    const queue = fakeQueue([
      { addedAt: NOW - 3000, startedAt: NOW - 1000, timeout: 45_000 },
      { addedAt: NOW - 2000, startedAt: NOW - 500, timeout: 45_000 },
    ]);

    const gauges = await measureQueue(queue, NOW);

    expect(gauges).toEqual({
      queue: "process_regular_nodes",
      concurrency: 40,
      limiterMax: 1000,
      limiterDurationSeconds: 5,
      activeJobs: 2,
      oldestWaitingSeconds: 0,
      stuckJobs: 0,
    });
  });

  it("reports how long the oldest waiting job has waited", async () => {
    const queue = fakeQueue([], { addedAt: NOW - 90_500 });

    const gauges = await measureQueue(queue, NOW);

    expect(gauges.oldestWaitingSeconds).toBe(90.5);
  });

  it("reports 0 for a waiting job whose delay ends in the future", async () => {
    const queue = fakeQueue([], { addedAt: NOW + 5000 });

    const gauges = await measureQueue(queue, NOW);

    expect(gauges.oldestWaitingSeconds).toBe(0);
  });

  it.each([
    {
      job: { addedAt: NOW, startedAt: NOW - 46_000, timeout: 45_000 },
      stuck: 1,
    },
    {
      job: { addedAt: NOW, startedAt: NOW - 45_000, timeout: 45_000 },
      stuck: 0,
    },
    { job: { addedAt: NOW, startedAt: NOW - 600_000, timeout: 0 }, stuck: 0 },
    { job: { addedAt: NOW, startedAt: NOW - 600_000 }, stuck: 0 },
    { job: { addedAt: NOW - 600_000, timeout: 45_000 }, stuck: 0 },
  ])("counts $job as $stuck stuck job", async ({ job, stuck }) => {
    const queue = fakeQueue([job]);

    const gauges = await measureQueue(queue, NOW);

    expect(gauges.stuckJobs).toBe(stuck);
  });
});

describe("waiting since", () => {
  it("is when a job that never started was added, plus its delay", () => {
    const job = { timestamp: NOW - 60_000, delay: 5000 };

    const since = waitingSince(job);

    expect(since).toBe(NOW - 55_000);
  });

  it("is the start of the last attempt for a job moved to delayed and promoted", async () => {
    // moveToDelayed keeps timestamp and opts.delay; promotion resets the
    // delay field to 0, so only processedOn tells the job came back.
    const job = {
      timestamp: NOW - 50 * 3_600_000,
      delay: 0,
      processedOn: NOW - 8000,
    };

    const gauges = await measureQueue(
      fakeQueue([], { addedAt: waitingSince(job) }),
      NOW
    );

    expect(gauges.oldestWaitingSeconds).toBe(8);
  });

  it("keeps the delay of a new job that has not started", () => {
    const job = { timestamp: NOW, delay: 30_000, processedOn: undefined };

    const since = waitingSince(job);

    expect(since).toBe(NOW + 30_000);
  });
});
