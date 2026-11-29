import { queues } from "app/queues";

/** The Prometheus metrics of the queues the metrics endpoint exports. */
export function queueMetrics(): Promise<string[]> {
  return Promise.all([
    queues.launches.run.metrics(),
    queues.launches.outputs.set.metrics(),
    queues.launches.errors.set.metrics(),
    queues.launches.interrupted.record.metrics(),
    queues.nodes.process.rapid.metrics(),
    queues.nodes.process.regular.metrics(),
    queues.nodes.process.deferred.metrics(),
    queues.nodes.process.protracted.metrics(),
    queues.packages.checkUpdates.metrics(),
    queues.packages.update.metrics(),
  ]);
}
