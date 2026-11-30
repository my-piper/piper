import { queues } from "app/queues";

type Queues = { [key: string]: Queues | { metrics(): Promise<string> } };

/** Every queue declared in app/queues, at any depth. */
function allQueues(group: Queues): { metrics(): Promise<string> }[] {
  return Object.values(group).flatMap((value) =>
    "metrics" in value && typeof value.metrics === "function"
      ? [value as { metrics(): Promise<string> }]
      : allQueues(value as Queues)
  );
}

/** The Prometheus metrics of every queue, for the metrics endpoint. */
export function queueMetrics(): Promise<string[]> {
  return Promise.all(allQueues(queues).map((queue) => queue.metrics()));
}
