import { describe, expect, it, vi } from "vitest";

function fakeQueue(name: string) {
  return { metrics: vi.fn().mockResolvedValue(`# ${name}`) };
}

vi.mock("app/queues", () => ({
  queues: {
    nodes: { process: { rapid: fakeQueue("process_rapid_nodes") } },
    launches: {
      run: fakeQueue("run_launch"),
      inputs: { set: fakeQueue("set_launch_inputs") },
      artefacts: { save: fakeQueue("save_node_artefacts") },
    },
  },
}));

const { queueMetrics } = await import("packages/monitoring/queue-metrics");

describe("queue metrics", () => {
  it("exports every declared queue", async () => {
    const metrics = await queueMetrics();

    expect(metrics.sort()).toEqual([
      "# process_rapid_nodes",
      "# run_launch",
      "# save_node_artefacts",
      "# set_launch_inputs",
    ]);
  });
});
