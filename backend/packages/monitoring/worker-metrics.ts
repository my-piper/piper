import { BUILTIN_PACKAGES } from "consts/registry";
import { NodeExecution } from "enums/node-execution";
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

// Pipeline Nodes are user-editable, so every label taken from one is bounded.
// A Node is counted by its package and id only when it runs a script from
// the Package Registry of that package (or is a built-in package's Node);
// any other Node (an inline script, a deploy node, an edited copy) is
// counted under this package and node, so its own id doesn't add series.
export const CUSTOM_NODE = "custom";
// The (package, node) pairs one process labels; later pairs count as this.
export const OTHER = "other";
export const MAX_NODE_SERIES = 500;

const EXECUTIONS = new Set<string>(Object.values(NodeExecution));
const NODE_ID = /^[a-z0-9_]{1,40}$/;

/** Which Node a metric counts: its execution type and catalog identity. */
export type NodeIdentity = {
  execution?: string;
  package?: string;
  // the Node's id within its package, not its key in the pipeline
  _id?: string;
  script?: string;
};

/** The execution type as a label: one of the known types or "other". */
export function executionLabel(execution: string | undefined): string {
  return execution && EXECUTIONS.has(execution) ? execution : OTHER;
}

function isCatalogNode({ package: pkg, _id, script }: NodeIdentity) {
  if (!pkg || !NODE_ID.test(pkg) || !_id || !NODE_ID.test(_id)) {
    return false;
  }
  return (
    BUILTIN_PACKAGES.has(pkg) ||
    (typeof script === "string" && script.startsWith(`registry:${pkg}@`))
  );
}

// "unavailable": the sandbox could not run the script, see
// SandboxUnavailableError; "user": the script ran and rejected the user's
// input, see UserError
export type DenoStatus =
  | "2xx"
  | "4xx"
  | "5xx"
  | "error"
  | "unavailable"
  | "user";

export function denoStatus(
  status: number | undefined,
  code?: string
): DenoStatus {
  if (status === 422 && code === "USER_ERROR") {
    return "user";
  }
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
  // a waiting Launch its scope had dropped joined it again
  observeScopeRejoined(scope: string): void;
  /**
   * Launches a scope dropped on a read: `ended` ones were over without having
   * left it, `lapsed` ones lost their heartbeat before they started.
   */
  observeScopeDropped(reason: "ended" | "lapsed", count: number): void;
  observeLaunchFinished(status: string): void;
  // a Launch ended as `done` with a required output unset (ADR 0035)
  observeOutputsMissing(project: string | undefined): void;
  // a message that did not reach Kafka: its analytics are lost
  observeStreamDropped(topic: string): void;
  render(): Promise<string>;
};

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
  const scopeRejoined = new Counter({
    name: "piper_launch_scope_rejoined_total",
    help: "Waiting Launches that joined their scope again after it dropped them",
    labelNames: ["scope"] as const,
    registers: [registry],
  });
  const scopeDropped = new Counter({
    name: "piper_launch_scope_dropped_total",
    help: "Launches a scope dropped: over without leaving it (ended) or without a heartbeat before they started (lapsed)",
    labelNames: ["reason"] as const,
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
    help: "Deno requests of a Node that returned no result, without rejected user input",
    labelNames: ["execution", "package", "node"] as const,
    registers: [registry],
  });
  const launchesFinished = new Counter({
    name: "piper_launches_finished_total",
    help: "Finished Launches by their status",
    labelNames: ["status"] as const,
    registers: [registry],
  });

  const outputsMissing = new Counter({
    name: "piper_launches_outputs_missing_total",
    help: "Launches that ended as done with nothing left to run and a required output unset, by Project id",
    labelNames: ["project_id"] as const,
    registers: [registry],
  });

  const streamDropped = new Counter({
    name: "piper_stream_dropped_total",
    help: "Messages for Kafka that were not delivered, by topic",
    labelNames: ["topic"] as const,
    registers: [registry],
  });

  let defaults = false;

  // the (package, node) pairs labelled so far, up to MAX_NODE_SERIES
  const nodeSeries = new Set<string>();
  function nodeLabels(node: NodeIdentity) {
    const execution = executionLabel(node.execution);
    if (!isCatalogNode(node)) {
      return { execution, package: CUSTOM_NODE, node: CUSTOM_NODE };
    }
    const key = `${node.package}/${node._id}`;
    if (!nodeSeries.has(key)) {
      if (nodeSeries.size >= MAX_NODE_SERIES) {
        return { execution, package: OTHER, node: OTHER };
      }
      nodeSeries.add(key);
    }
    return { execution, package: node.package, node: node._id };
  }

  return {
    contentType: registry.contentType,
    collectDefaults() {
      if (!defaults) {
        defaults = true;
        collectDefaultMetrics({ register: registry });
      }
    },
    observeNodeRun(execution, waitSeconds, durationSeconds) {
      const labels = { execution: executionLabel(execution) };
      queueWait.observe(labels, waitSeconds);
      runDuration.observe(labels, durationSeconds);
    },
    observeNodeExecution(node, result) {
      executions.inc({ ...nodeLabels(node), result });
    },
    observeDenoRequest(node, status, seconds) {
      denoDuration.observe(
        { execution: executionLabel(node.execution), status },
        seconds
      );
      if (status !== "2xx" && status !== "user") {
        denoErrors.inc(nodeLabels(node));
      }
    },
    observeLaunchStarted(seconds) {
      scopeWait.observe(seconds);
    },
    observeScopeRejoined(scope) {
      scopeRejoined.inc({ scope });
    },
    observeScopeDropped(reason, count) {
      scopeDropped.inc({ reason }, count);
    },
    observeLaunchFinished(status) {
      launchesFinished.inc({ status });
    },
    observeOutputsMissing(project) {
      outputsMissing.inc({ project_id: project ?? "" });
    },
    observeStreamDropped(topic) {
      streamDropped.inc({ topic });
    },
    render: () => registry.metrics(),
  };
}

/** The worker process's metrics, served on its `-h` health port. */
export const workerMetrics = createWorkerMetrics();
