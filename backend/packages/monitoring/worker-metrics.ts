import {
  collectDefaultMetrics,
  Counter,
  Histogram,
  Registry,
} from "prom-client";

// One bucket set for every timing of the runtime metrics, in seconds.
export const TIMING_BUCKETS = [
  0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600,
];

// A Node without a Node Package (an inline script, a deploy node) is counted
// under this package and node, so its own id doesn't add series.
export const CUSTOM_NODE = "custom";

/** Which Node a counter counts: its execution type and catalog identity. */
export type NodeIdentity = {
  execution?: string;
  package?: string;
  // the Node's id within its package, not its key in the pipeline
  _id?: string;
};

export type DenoStatus = "2xx" | "4xx" | "5xx" | "error";

export function denoStatus(status: number | undefined): DenoStatus {
  if (!status) {
    return "error";
  }
  if (status >= 500) {
    return "5xx";
  }
  if (status >= 400) {
    return "4xx";
  }
  return "2xx";
}

export type WorkerMetrics = {
  contentType: string;
  // collects the process metrics too; called by a worker that serves them
  collectDefaults(): void;
  observeNodeRun(
    execution: string | undefined,
    waitSeconds: number,
    durationSeconds: number
  ): void;
  observeNodeExecution(node: NodeIdentity, result: string): void;
  observeDenoRequest(
    node: NodeIdentity,
    status: DenoStatus,
    seconds: number
  ): void;
  observeLaunchStarted(scopeWaitSeconds: number): void;
  observeLaunchFinished(status: string): void;
  render(): Promise<string>;
};

function nodeLabels({ execution, package: pkg, _id }: NodeIdentity) {
  return {
    execution: execution ?? "",
    package: pkg || CUSTOM_NODE,
    node: pkg ? (_id ?? "") : CUSTOM_NODE,
  };
}

// Event metrics of a worker process, kept in their own prom-client registry
// and recorded where the event happens. Recording only updates in-memory
// values; nothing is computed until a scrape renders them.
export function createWorkerMetrics(): WorkerMetrics {
  const registry = new Registry();

  const queueWait = new Histogram({
    name: "piper_node_queue_wait_seconds",
    help: "Time a Node's job waited from when it was due to its processing start",
    labelNames: ["execution"] as const,
    buckets: TIMING_BUCKETS,
    registers: [registry],
  });
  const runDuration = new Histogram({
    name: "piper_node_run_duration_seconds",
    help: "Time of one run of a Node by a queue job",
    labelNames: ["execution"] as const,
    buckets: TIMING_BUCKETS,
    registers: [registry],
  });
  const denoDuration = new Histogram({
    name: "piper_deno_request_duration_seconds",
    help: "Time of a Node script request to Deno, by its status class",
    labelNames: ["execution", "status"] as const,
    buckets: TIMING_BUCKETS,
    registers: [registry],
  });
  const scopeWait = new Histogram({
    name: "piper_launch_scope_wait_seconds",
    help: "Time a scoped Launch waited from its launch to its start",
    buckets: TIMING_BUCKETS,
    registers: [registry],
  });
  const executions = new Counter({
    name: "piper_node_executions_total",
    help: "Finished Node executions by their result",
    labelNames: ["execution", "package", "node", "result"] as const,
    registers: [registry],
  });
  const denoErrors = new Counter({
    name: "piper_deno_errors_total",
    help: "Deno requests of a Node that returned no result",
    labelNames: ["execution", "package", "node"] as const,
    registers: [registry],
  });
  const launchesFinished = new Counter({
    name: "piper_launches_finished_total",
    help: "Finished Launches by their status",
    labelNames: ["status"] as const,
    registers: [registry],
  });

  let defaults = false;

  return {
    contentType: registry.contentType,
    collectDefaults() {
      if (!defaults) {
        defaults = true;
        collectDefaultMetrics({ register: registry });
      }
    },
    observeNodeRun(execution, waitSeconds, durationSeconds) {
      const labels = { execution: execution ?? "" };
      queueWait.observe(labels, waitSeconds);
      runDuration.observe(labels, durationSeconds);
    },
    observeNodeExecution(node, result) {
      executions.inc({ ...nodeLabels(node), result });
    },
    observeDenoRequest(node, status, seconds) {
      denoDuration.observe(
        { execution: node.execution ?? "", status },
        seconds
      );
      if (status !== "2xx") {
        denoErrors.inc(nodeLabels(node));
      }
    },
    observeLaunchStarted(seconds) {
      scopeWait.observe(seconds);
    },
    observeLaunchFinished(status) {
      launchesFinished.inc({ status });
    },
    render: () => registry.metrics(),
  };
}

/** The worker process's metrics, served on its `-h` health port. */
export const workerMetrics = createWorkerMetrics();
