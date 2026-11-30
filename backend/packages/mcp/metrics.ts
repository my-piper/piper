import { TIMING_BUCKETS } from "packages/monitoring/worker-metrics";
import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  Registry,
} from "prom-client";
import { BlockedCalls } from "./blocked-calls";
import { CallOutcome } from "./tools";

/**
 * How a tool call ended: a CallOutcome, or `error` for a call that threw
 * instead of answering a result.
 */
export type CallMetricOutcome = CallOutcome | "error";

export type McpMetrics = {
  contentType: string;
  observeCall(outcome: CallMetricOutcome, seconds: number): void;
  render(): Promise<string>;
};

/** Metrics of one MCP app, kept in their own prom-client registry. */
export function createMcpMetrics(blocked: BlockedCalls): McpMetrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });

  const calls = new Counter({
    name: "piper_mcp_tool_calls_total",
    help: "MCP Deploy tool calls by how they ended",
    labelNames: ["outcome"] as const,
    registers: [registry],
  });
  const duration = new Histogram({
    name: "piper_mcp_call_duration_seconds",
    help: "Time to answer an MCP Deploy tool call",
    buckets: TIMING_BUCKETS,
    registers: [registry],
  });
  new Gauge({
    name: "piper_mcp_blocked_calls",
    help: "MCP tool calls waiting for their launch now",
    registers: [registry],
    collect() {
      this.set(blocked.size);
    },
  });

  return {
    contentType: registry.contentType,
    observeCall(outcome, seconds) {
      calls.inc({ outcome });
      duration.observe(seconds);
    },
    render: () => registry.metrics(),
  };
}
