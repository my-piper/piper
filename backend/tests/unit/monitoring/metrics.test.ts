import { createMonitoringMetrics } from "packages/monitoring/metrics";
import type {
  ActiveScope,
  RunningLaunch,
  UnstartedLaunch,
} from "packages/launches/live-state/live-state";
import { LaunchSource } from "packages/monitoring/launch-gauges";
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
    limiter: { max: 1000, duration: 180_000 },
    activeJobs: async () => active,
    oldestWaitingJob: async () => oldestWaiting,
  };
}

function fakeLaunches(
  launches: RunningLaunch[] = [],
  scopes: ActiveScope[] = [],
  unstarted: UnstartedLaunch[] = []
): LaunchSource {
  return {
    running: async () => launches,
    activeScopes: async () => scopes,
    unstarted: async () => unstarted,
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
      launches: fakeLaunches(),
      queuedLaunches: async () => new Set(),
      bullmqMetrics: async () => [],
      now: () => NOW,
    });

    const text = await metrics.render();

    expect(text).toContain(
      'piper_queue_concurrency{queue="process_rapid_nodes"} 50'
    );
    expect(text).toContain(
      'piper_queue_limiter_max{queue="process_rapid_nodes"} 1000'
    );
    expect(text).toContain(
      'piper_queue_limiter_duration_seconds{queue="process_rapid_nodes"} 180'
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
      limiter: { max: 3000, duration: 10_000 },
      activeJobs: async () => active,
      oldestWaitingJob: async () => null,
    };
    const metrics = createMonitoringMetrics({
      queues: [queue],
      launches: fakeLaunches(),
      queuedLaunches: async () => new Set(),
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
      launches: fakeLaunches(),
      queuedLaunches: async () => new Set(),
      bullmqMetrics: async () => bullmq,
      now: () => NOW,
    });

    const text = await metrics.render();

    expect(text).toContain("process_cpu_seconds_total");
    expect(text.endsWith(`\n${bullmq[0]}`)).toBe(true);
    expect(metrics.contentType).toMatch(/^text\/plain/);
  });

  it("renders the launch and scope gauges", async () => {
    const launches = fakeLaunches(
      [
        {
          launch: "a",
          startedAt: NOW - 30_000,
          activeUntil: NOW,
          heartbeat: true,
          project: "project-a",
          projectTitle: "Project A",
          pipeline: "Pipeline",
        },
        {
          launch: "b",
          startedAt: NOW - 600_000,
          activeUntil: NOW - 400_000,
          heartbeat: false,
          project: "project-a",
          projectTitle: "Project A",
          pipeline: "Pipeline",
        },
      ],
      [
        { scope: "scope-a", maxConcurrent: 2, waiting: 3, launches: ["a"] },
        { scope: "scope-b", maxConcurrent: null, waiting: 1, launches: ["c"] },
      ],
      [
        { launch: "c", launchedAt: NOW - 60_000, scoped: true },
        { launch: "d", launchedAt: NOW - 60_000, scoped: false },
        { launch: "e", launchedAt: NOW - 1_000, scoped: false },
        { launch: "f", launchedAt: NOW - 60_000, scoped: true },
      ]
    );
    const metrics = createMonitoringMetrics({
      queues: [],
      launches,
      queuedLaunches: async () => new Set(),
      bullmqMetrics: async () => [],
      now: () => NOW,
    });

    const text = await metrics.render();

    expect(text).toContain("piper_launches_running 1");
    expect(text).toContain(
      'piper_launches_running_by_pipeline{project="project-a",project_title="Project A",pipeline="Pipeline"} 1'
    );
    expect(text).toContain("piper_launches_stalled 1");
    expect(text).toContain("piper_launch_oldest_running_seconds 30");
    expect(text).toContain('piper_scope_waiting{scope="scope-a"} 3');
    expect(text).toContain('piper_scope_max_concurrent{scope="scope-a"} 2');
    expect(text).toContain('piper_scope_waiting{scope="scope-b"} 1');
    expect(text).not.toContain('piper_scope_max_concurrent{scope="scope-b"}');
    expect(text).toContain('piper_scope_stalled{scope="scope-a"} 0');
    expect(text).toContain('piper_scope_stalled{scope="scope-b"} 1');
    expect(text).toContain("piper_unscoped_stalled 1");
    expect(text).toContain("piper_scope_unlisted 1");
  });

  it("drops the series of pipelines and scopes that are gone", async () => {
    let running: RunningLaunch[] = [
      {
        launch: "a",
        startedAt: NOW,
        activeUntil: NOW,
        heartbeat: true,
        project: "project-a",
        projectTitle: "Project A",
        pipeline: "Pipeline",
      },
    ];
    let scopes: ActiveScope[] = [
      { scope: "scope-a", maxConcurrent: 2, waiting: 3, launches: [] },
    ];
    const metrics = createMonitoringMetrics({
      queues: [],
      launches: {
        running: async () => running,
        activeScopes: async () => scopes,
        unstarted: async () => [],
      },
      queuedLaunches: async () => new Set(),
      bullmqMetrics: async () => [],
      now: () => NOW,
    });
    await metrics.render();
    running = [];
    scopes = [];

    const text = await metrics.render();

    expect(text).toContain("piper_launches_running 0");
    expect(text).not.toContain("piper_launches_running_by_pipeline{");
    expect(text).not.toContain("piper_scope_waiting{");
    expect(text).not.toContain("piper_scope_max_concurrent{");
    expect(text).not.toContain("piper_scope_stalled{");
  });
});
