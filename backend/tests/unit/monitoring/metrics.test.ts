import { createMonitoringMetrics } from "packages/monitoring/metrics";
import { InspectedQueue, QueueJob } from "packages/monitoring/queue-gauges";
import { describe, expect, it } from "vitest";

const NOW = Date.parse("2026-11-30T12:00:00Z");

function fakeQueue(
  name: string,
  concurrency: number,
  active: QueueJob[],
  oldestWaiting: QueueJob | null
): InspectedQueue {
  return {
    name,
    concurrency,
    activeJobs: async () => active,
    oldestWaitingJob: async () => oldestWaiting,
  };
}

describe("monitoring metrics", () => {
  it("renders the queue gauges labelled by queue name", async () => {
    const metrics = createMonitoringMetrics({
      queues: [
        fakeQueue(
          "process_rapid_nodes",
          50,
          [{ addedAt: NOW, startedAt: NOW - 6000, timeout: 5000 }],
          { addedAt: NOW - 2000 }
        ),
        fakeQueue("run_launch", 30, [], null),
      ],
      bullmqMetrics: async () => [],
      now: () => NOW,
    });

    const text = await metrics.render();

    expect(text).toContain(
      'piper_queue_concurrency{queue="process_rapid_nodes"} 50'
    );
    expect(text).toContain(
      'piper_queue_active_jobs{queue="process_rapid_nodes"} 1'
    );
    expect(text).toContain(
      'piper_queue_oldest_waiting_seconds{queue="process_rapid_nodes"} 2'
    );
    expect(text).toContain(
      'piper_queue_stuck_jobs{queue="process_rapid_nodes"} 1'
    );
    expect(text).toContain('piper_queue_concurrency{queue="run_launch"} 30');
    expect(text).toContain(
      'piper_queue_oldest_waiting_seconds{queue="run_launch"} 0'
    );
  });

  it("measures the queues again on every scrape", async () => {
    let active: QueueJob[] = [];
    const queue: InspectedQueue = {
      name: "run_launch",
      concurrency: 30,
      activeJobs: async () => active,
      oldestWaitingJob: async () => null,
    };
    const metrics = createMonitoringMetrics({
      queues: [queue],
      bullmqMetrics: async () => [],
      now: () => NOW,
    });
    await metrics.render();
    active = [{ addedAt: NOW, startedAt: NOW }];

    const text = await metrics.render();

    expect(text).toContain('piper_queue_active_jobs{queue="run_launch"} 1');
  });

  it("keeps the process metrics and appends BullMQ's metrics unchanged", async () => {
    const bullmq = [
      '# HELP bullmq_job_count Number of jobs in the queue by state\n# TYPE bullmq_job_count gauge\nbullmq_job_count{queue="run_launch", state="waiting"} 3',
    ];
    const metrics = createMonitoringMetrics({
      queues: [],
      bullmqMetrics: async () => bullmq,
      now: () => NOW,
    });

    const text = await metrics.render();

    expect(text).toContain("process_cpu_seconds_total");
    expect(text.endsWith(`\n${bullmq[0]}`)).toBe(true);
    expect(metrics.contentType).toMatch(/^text\/plain/);
  });
});
