import {
  createWorkerMetrics,
  denoStatus,
  MAX_NODE_SERIES,
} from "packages/monitoring/worker-metrics";
import { describe, expect, it } from "vitest";

const CATALOG_NODE = {
  execution: "rapid",
  package: "openai",
  _id: "chat",
  script: "registry:openai@3/chat.js",
};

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
      name: "a built-in package's node by its package and id",
      node: { execution: "regular", package: "core", _id: "echo" },
      labels: 'execution="regular",package="core",node="echo"',
    },
    {
      name: "a node without a package as custom",
      node: { execution: "regular", _id: "my_inline_node" },
      labels: 'execution="regular",package="custom",node="custom"',
    },
    {
      name: "an inline script claiming a package as custom",
      node: {
        execution: "regular",
        package: "openai",
        _id: "made_up_node",
        script: "function run() {}",
      },
      labels: 'execution="regular",package="custom",node="custom"',
    },
    {
      name: "a script of another package as custom",
      node: { ...CATALOG_NODE, package: "anthropic" },
      labels: 'execution="rapid",package="custom",node="custom"',
    },
    {
      name: "an unknown execution type as other",
      node: { ...CATALOG_NODE, execution: "user_defined_123" },
      labels: 'execution="other",package="openai",node="chat"',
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

  it("counts the node pairs beyond the cap as other", async () => {
    const metrics = createWorkerMetrics();
    for (let i = 0; i < MAX_NODE_SERIES; i++) {
      metrics.observeNodeExecution(
        { ...CATALOG_NODE, _id: `node_${i}` },
        "done"
      );
    }

    metrics.observeNodeExecution({ ...CATALOG_NODE, _id: "one_more" }, "done");
    metrics.observeNodeExecution({ ...CATALOG_NODE, _id: "node_0" }, "done");
    const text = await metrics.render();

    expect(text).toContain(
      'piper_node_executions_total{execution="rapid",package="other",node="other",result="done"} 1'
    );
    expect(text).toContain(
      'piper_node_executions_total{execution="rapid",package="openai",node="node_0",result="done"} 2'
    );
    expect(text).not.toContain('node="one_more"');
  });

  it.each([
    { execution: "rapid", label: "rapid" },
    { execution: "x".repeat(100), label: "other" },
    { execution: undefined, label: "other" },
  ])(
    "labels the timings of the execution $label",
    async ({ execution, label }) => {
      const metrics = createWorkerMetrics();

      metrics.observeNodeRun(execution, 1, 1);
      metrics.observeDenoRequest({ execution }, "2xx", 1);
      const text = await metrics.render();

      expect(text).toContain(
        `piper_node_run_duration_seconds_count{execution="${label}"} 1`
      );
      expect(text).toContain(
        `piper_deno_request_duration_seconds_count{execution="${label}",status="2xx"} 1`
      );
    }
  );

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

  it("observes rejected user input without counting an error", async () => {
    const metrics = createWorkerMetrics();

    metrics.observeDenoRequest(CATALOG_NODE, "user", 1);
    const text = await metrics.render();

    expect(text).toContain(
      'piper_deno_request_duration_seconds_count{execution="rapid",status="user"} 1'
    );
    expect(text).not.toContain("piper_deno_errors_total{");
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

  it("renders the Launches that joined their scope again", async () => {
    const metrics = createWorkerMetrics();

    metrics.observeScopeRejoined("detector");
    metrics.observeScopeRejoined("detector");
    const text = await metrics.render();

    expect(text).toContain(
      'piper_launch_scope_rejoined_total{scope="detector"} 2'
    );
  });

  it("counts Launches that ended without a required output by Project id", async () => {
    const metrics = createWorkerMetrics();

    metrics.observeOutputsMissing("project-1");
    metrics.observeOutputsMissing("project-1");
    metrics.observeOutputsMissing(undefined);

    const text = await metrics.render();
    expect(text).toContain(
      'piper_launches_outputs_missing_total{project_id="project-1"} 2'
    );
    expect(text).toContain(
      'piper_launches_outputs_missing_total{project_id=""} 1'
    );
  });

  it("renders the Launches a scope dropped by their reason", async () => {
    const metrics = createWorkerMetrics();

    metrics.observeScopeDropped("ended", 2);
    metrics.observeScopeDropped("lapsed", 1);
    const text = await metrics.render();

    expect(text).toContain(
      'piper_launch_scope_dropped_total{reason="ended"} 2'
    );
    expect(text).toContain(
      'piper_launch_scope_dropped_total{reason="lapsed"} 1'
    );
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
