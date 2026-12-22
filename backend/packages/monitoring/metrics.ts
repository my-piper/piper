import {
  LaunchSource,
  measureLaunches,
  QueuedLaunches,
} from "packages/monitoring/launch-gauges";
import { InspectedQueue, measureQueue } from "packages/monitoring/queue-gauges";
import { collectDefaultMetrics, Gauge, Registry } from "prom-client";

export type MonitoringMetrics = {
  contentType: string;
  render(): Promise<string>;
};

export type MonitoringSources = {
  queues: InspectedQueue[];
  launches: LaunchSource;
  queuedLaunches: QueuedLaunches;
  // BullMQ's own Prometheus text (`bullmq_job_count`, …), appended as is.
  bullmqMetrics(): Promise<string[]>;
  now?: () => number;
};

// Metrics of the metrics app, kept in their own prom-client registry. The
// queue gauges are measured on every scrape, once per queue, and labelled
// by the BullMQ queue name (`queue`). The Launch gauges are measured from
// the live state's indexes; their labelled series are reset on every scrape,
// so a pipeline or scope that has nothing running disappears.
export function createMonitoringMetrics({
  queues,
  launches,
  queuedLaunches,
  bullmqMetrics,
  now = Date.now,
}: MonitoringSources): MonitoringMetrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });

  const labelNames = ["queue"] as const;
  const gauge = (name: string, help: string) =>
    new Gauge({ name, help, labelNames, registers: [registry] });
  const concurrency = gauge(
    "piper_queue_concurrency",
    "Configured worker concurrency of a queue, per worker replica"
  );
  const limiterMax = gauge(
    "piper_queue_limiter_max",
    "Jobs a queue starts at most per limiter window, across all its workers"
  );
  const limiterDuration = gauge(
    "piper_queue_limiter_duration_seconds",
    "Length of a queue's rate limiter window"
  );
  const activeJobs = gauge(
    "piper_queue_active_jobs",
    "Jobs of a queue being processed now"
  );
  const oldestWaiting = gauge(
    "piper_queue_oldest_waiting_seconds",
    "Time the oldest waiting job of a queue has waited since it last entered the wait list, 0 when none waits"
  );
  const stuckJobs = gauge(
    "piper_queue_stuck_jobs",
    "Active jobs of a queue running longer than their timeout"
  );

  const launchesRunning = new Gauge({
    name: "piper_launches_running",
    help: "Started Launches that have not finished and are not stalled",
    registers: [registry],
  });
  const launchesByPipeline = new Gauge({
    name: "piper_launches_running_by_pipeline",
    help: "Running Launches per pipeline of a Project",
    labelNames: ["project", "project_title", "pipeline"] as const,
    registers: [registry],
  });
  const launchesStalled = new Gauge({
    name: "piper_launches_stalled",
    help: "Started Launches that have not finished and gave no sign of activity for LAUNCH_STALLED_GRACE_S past their active-until",
    registers: [registry],
  });
  const oldestRunning = new Gauge({
    name: "piper_launch_oldest_running_seconds",
    help: "Age of the oldest running Launch since its start, 0 when none runs",
    registers: [registry],
  });
  const scopeWaiting = new Gauge({
    name: "piper_scope_waiting",
    help: "Live Launches of a concurrency scope waiting for their turn",
    labelNames: ["scope"] as const,
    registers: [registry],
  });
  const scopeMaxConcurrent = new Gauge({
    name: "piper_scope_max_concurrent",
    help: "Launches a concurrency scope runs at once",
    labelNames: ["scope"] as const,
    registers: [registry],
  });
  const scopeStalled = new Gauge({
    name: "piper_scope_stalled",
    help: "Launches of a concurrency scope with no Node started STALLED_AT_START_AFTER (30 s) past their launch: started with no job left in a node queue, or waiting while the scope has a free slot",
    labelNames: ["scope"] as const,
    registers: [registry],
  });
  const unscopedStalled = new Gauge({
    name: "piper_unscoped_stalled",
    help: "Launches without a concurrency scope with no Node started STALLED_AT_START_AFTER (30 s) past their launch and no job left in a node queue",
    registers: [registry],
  });

  const scopeUnlisted = new Gauge({
    name: "piper_scope_unlisted",
    help: "Scoped Launches with no Node started STALLED_AT_START_AFTER (30 s) past their launch that are in no concurrency scope's list: dropped and not joined again",
    registers: [registry],
  });

  async function measureLaunchGauges() {
    const gauges = await measureLaunches(launches, queuedLaunches, now());
    launchesRunning.set(gauges.running);
    launchesStalled.set(gauges.stalled);
    oldestRunning.set(gauges.oldestRunningSeconds);
    unscopedStalled.set(gauges.unscopedStalled);
    scopeUnlisted.set(gauges.scopeUnlisted);
    launchesByPipeline.reset();
    for (const {
      project,
      projectTitle,
      pipeline,
      running,
    } of gauges.byPipeline) {
      launchesByPipeline.set(
        { project, project_title: projectTitle, pipeline },
        running
      );
    }
    scopeWaiting.reset();
    scopeMaxConcurrent.reset();
    scopeStalled.reset();
    for (const { scope, waiting, maxConcurrent, stalled } of gauges.scopes) {
      scopeWaiting.set({ scope }, waiting);
      scopeStalled.set({ scope }, stalled);
      if (maxConcurrent !== null) {
        scopeMaxConcurrent.set({ scope }, maxConcurrent);
      }
    }
  }

  async function measureQueues() {
    const at = now();
    const measured = await Promise.all(
      queues.map((queue) => measureQueue(queue, at))
    );
    for (const gauges of measured) {
      const labels = { queue: gauges.queue };
      concurrency.set(labels, gauges.concurrency);
      limiterMax.set(labels, gauges.limiterMax);
      limiterDuration.set(labels, gauges.limiterDurationSeconds);
      activeJobs.set(labels, gauges.activeJobs);
      oldestWaiting.set(labels, gauges.oldestWaitingSeconds);
      stuckJobs.set(labels, gauges.stuckJobs);
    }
  }

  return {
    contentType: registry.contentType,
    async render() {
      const [, , bullmq] = await Promise.all([
        measureQueues(),
        measureLaunchGauges(),
        bullmqMetrics(),
      ]);
      return [await registry.metrics(), ...bullmq].join("\n");
    },
  };
}
