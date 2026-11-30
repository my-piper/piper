import { InspectedQueue, measureQueue } from "packages/monitoring/queue-gauges";
import { collectDefaultMetrics, Gauge, Registry } from "prom-client";

export type MonitoringMetrics = {
  contentType: string;
  render(): Promise<string>;
};

export type MonitoringSources = {
  queues: InspectedQueue[];
  // BullMQ's own Prometheus text (`bullmq_job_count`, …), appended as is.
  bullmqMetrics(): Promise<string[]>;
  now?: () => number;
};

// Metrics of the metrics app, kept in their own prom-client registry. The
// queue gauges are measured on every scrape, once per queue, and labelled
// by the BullMQ queue name (`queue`).
export function createMonitoringMetrics({
  queues,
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
  const activeJobs = gauge(
    "piper_queue_active_jobs",
    "Jobs of a queue being processed now"
  );
  const oldestWaiting = gauge(
    "piper_queue_oldest_waiting_seconds",
    "Age of the oldest waiting job of a queue, 0 when none waits"
  );
  const stuckJobs = gauge(
    "piper_queue_stuck_jobs",
    "Active jobs of a queue running longer than their timeout"
  );

  async function measure() {
    const at = now();
    const measured = await Promise.all(
      queues.map((queue) => measureQueue(queue, at))
    );
    for (const gauges of measured) {
      const labels = { queue: gauges.queue };
      concurrency.set(labels, gauges.concurrency);
      activeJobs.set(labels, gauges.activeJobs);
      oldestWaiting.set(labels, gauges.oldestWaitingSeconds);
      stuckJobs.set(labels, gauges.stuckJobs);
    }
  }

  return {
    contentType: registry.contentType,
    async render() {
      const [, bullmq] = await Promise.all([measure(), bullmqMetrics()]);
      return [await registry.metrics(), ...bullmq].join("\n");
    },
  };
}
