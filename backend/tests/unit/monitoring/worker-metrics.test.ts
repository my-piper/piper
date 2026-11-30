import {
  createWorkerMetrics,
  denoStatus,
} from "packages/monitoring/worker-metrics";
import { describe, expect, it } from "vitest";

const CATALOG_NODE = { execution: "rapid", package: "openai", _id: "chat" };

describe("worker metrics", () => {
  it("renders a node run as queue wait and run duration by execution", async () => {
    const metrics = createWorkerMetrics();

    metrics.observeNodeRun("regular", 0.3, 4);
    const text = await metrics.render();

    expect(text).toContain(
      'piper_node_queue_wait_seconds_bucket{le="0.5",execution="regular"} 1'
    );
    expect(text).toContain(
      'piper_node_queue_wait_seconds_bucket{le="0.25",execution="regular"} 0'
    );
    expect(text).toContain(
      'piper_node_run_duration_seconds_bucket{le="5",execution="regular"} 1'
    );
    expect(text).toContain(
      'piper_node_run_duration_seconds_bucket{le="600",execution="regular"} 1'
    );
    expect(text).toContain(
      'piper_node_run_duration_seconds_sum{execution="regular"} 4'
    );
  });

  it.each([
    {
      name: "a catalog node by its package and id",
      node: CATALOG_NODE,
      labels: 'execution="rapid",package="openai",node="chat"',
    },
    {
      name: "a node without a package as custom",
      node: { execution: "regular", _id: "my_inline_node" },
      labels: 'execution="regular",package="custom",node="custom"',
    },
  ])("counts the execution of $name", async ({ node, labels }) => {
    const metrics = createWorkerMetrics();

    metrics.observeNodeExecution(node, "timeout");
    metrics.observeNodeExecution(node, "timeout");
    const text = await metrics.render();

    expect(text).toContain(
      `piper_node_executions_total{${labels},result="timeout"} 2`
    );
  });

  it("observes a Deno request by its status class without counting an error", async () => {
    const metrics = createWorkerMetrics();

    metrics.observeDenoRequest(CATALOG_NODE, "2xx", 0.04);
    const text = await metrics.render();

    expect(text).toContain(
      'piper_deno_request_duration_seconds_bucket{le="0.05",execution="rapid",status="2xx"} 1'
    );
    expect(text).not.toContain("piper_deno_errors_total{");
  });

  it("counts a Deno request without a result as an error of its node", async () => {
    const metrics = createWorkerMetrics();

    metrics.observeDenoRequest(CATALOG_NODE, "5xx", 1);
    metrics.observeDenoRequest(CATALOG_NODE, "error", 0.01);
    const text = await metrics.render();

    expect(text).toContain(
      'piper_deno_errors_total{execution="rapid",package="openai",node="chat"} 2'
    );
    expect(text).toContain(
      'piper_deno_request_duration_seconds_count{execution="rapid",status="5xx"} 1'
    );
  });

  it("renders the scope wait and the finished Launches", async () => {
    const metrics = createWorkerMetrics();

    metrics.observeLaunchStarted(12);
    metrics.observeLaunchFinished("done");
    metrics.observeLaunchFinished("error");
    metrics.observeLaunchFinished("done");
    const text = await metrics.render();

    expect(text).toContain('piper_launch_scope_wait_seconds_bucket{le="30"} 1');
    expect(text).toContain('piper_launch_scope_wait_seconds_bucket{le="10"} 0');
    expect(text).toContain('piper_launches_finished_total{status="done"} 2');
    expect(text).toContain('piper_launches_finished_total{status="error"} 1');
  });

  it("adds the process metrics once they are collected", async () => {
    const metrics = createWorkerMetrics();

    const before = await metrics.render();
    metrics.collectDefaults();
    metrics.collectDefaults();
    const after = await metrics.render();

    expect(before).not.toContain("process_cpu_seconds_total");
    expect(after).toContain("process_cpu_seconds_total");
    expect(metrics.contentType).toContain("text/plain");
  });

  it.each([
    { status: 200, expected: "2xx" },
    { status: 422, expected: "4xx" },
    { status: 400, expected: "4xx" },
    { status: 502, expected: "5xx" },
    { status: undefined, expected: "error" },
  ])("classes the Deno status $status as $expected", ({ status, expected }) => {
    expect(denoStatus(status)).toBe(expected);
  });
});
