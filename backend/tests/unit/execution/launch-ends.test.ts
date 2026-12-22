import {
  doubles,
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { nodeExecutionFixture } from "../../helpers/node-execution";
import { spyOnLiveState } from "../../helpers/live-state";
import { EXECUTION_TIME } from "../../fixtures/launch";
import type { Job } from "app/queue";
import { processNodeError } from "jobs/process-node/process-node-error";
import { processNode } from "jobs/process-node/process-node-handler";
import { ProcessNodeJob } from "models/jobs/process-node-job";
import { PipelineOutput } from "models/pipeline";
import { abandonLaunch } from "packages/launches/abandon-launch";
import {
  NO_OUTPUT_ERROR,
  NOTHING_RAN_ERROR,
} from "packages/launches/end-launch";
import { waitForLaunch } from "packages/launches/wait-for-launch";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import { NodeJobResult } from "types/node";
import { toInstance } from "utils/transform";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const HOUR = 3_600_000;

let context: ReturnType<typeof nodeExecutionFixture>;

function returns(outputs: object) {
  return { result: { __type: "next", outputs }, logs: [] };
}

function outputFrom(node: string) {
  return toInstance(
    {
      type: "json",
      flows: { [`${node}_out`]: { from: node, output: "result" } },
    },
    PipelineOutput
  );
}

// stores the Launch as the test changed it, kicked with these jobs
async function kicked(jobs = ["job-test"]) {
  await context.store();
  await liveState.kicked(context.launch._id, jobs);
}

// the ids of the jobs planned for sink_node
function sinkJobs(): string[] {
  return doubles.plans.regular.mock.calls.map(
    ([, options]) => (options as { jobId: string }).jobId
  );
}

function runSink(id: string) {
  return processNode(
    new ProcessNodeJob({ launch: context.launch._id, node: "sink_node" }),
    { ...context.job, id } as unknown as Job
  );
}

function recorded() {
  return doubles.metrics.launchRuns.mock.calls.map(
    ([row]) => (row as { status: string }).status
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  resetExecutionDoubles();
  context = nodeExecutionFixture();
  // `result` comes from echo_node; nothing ever sets `summary`
  context.launch.pipeline.outputs.set("summary", outputFrom("sink_node"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a Launch with nothing left to run", () => {
  it("is done with the outputs it has once its last job completed", async () => {
    const missing = vi.spyOn(workerMetrics, "observeOutputsMissing");
    await kicked();

    await context.handle();
    const before = recorded();
    doubles.execute.mockResolvedValue(returns({}));
    const last = await runSink(sinkJobs()[0]);

    expect(before).toEqual([]);
    expect(last).toBe(NodeJobResult.NODE_PROCESSED);
    expect(recorded()).toEqual(["done"]);
    expect(await liveState.errors(context.launch._id)).toEqual([]);
    expect(missing).toHaveBeenCalledExactlyOnceWith("project-test");
    expect(doubles.metrics.finished).toHaveBeenCalledOnce();
    expect(doubles.notify).toHaveBeenCalledWith(
      "user:user-test",
      "pipeline_done",
      expect.objectContaining({ launch: context.launch._id })
    );
    expect((await liveState.scopeQueue("scope_test", 10)).waiting).toBe(0);
  });

  it("is done when its last job ends without running its Node", async () => {
    context.launch.pipeline.nodes.get("sink_node").inputs.set("extra", {
      ...context.launch.pipeline.nodes.get("sink_node").inputs.get("value"),
    });
    await kicked();

    await context.handle();
    const last = await runSink(sinkJobs()[0]);

    expect(last).toBe(NodeJobResult.NODE_INPUTS_NOT_READY_YET);
    expect(recorded()).toEqual(["done"]);
  });

  it("is an error at once when it set no output", async () => {
    doubles.execute.mockResolvedValue(returns({}));
    await kicked();

    await context.handle();

    expect(recorded()).toEqual(["error"]);
    expect(await liveState.errorsWithFailures(context.launch._id)).toEqual({
      errors: [NO_OUTPUT_ERROR],
      failures: [
        expect.objectContaining({ node: "", message: NO_OUTPUT_ERROR }),
      ],
    });
    expect(doubles.plans.errors).toHaveBeenCalledExactlyOnceWith({
      launch: context.launch._id,
    });
    expect(doubles.metrics.finished).not.toHaveBeenCalled();
  });

  it("counts an output set to null as set", async () => {
    doubles.execute.mockResolvedValue(returns({ result: null }));
    await kicked();

    await context.handle();
    for (const job of sinkJobs()) {
      await runSink(job);
    }

    expect(recorded()).toEqual(["done"]);
  });

  it("is done after a run of a single Node", async () => {
    context.launch.launchRequest.inclusive = { nodes: ["echo_node"] };
    context.launch.pipeline.outputs = new Map([
      ["summary", outputFrom("sink_node")],
    ]);
    await kicked();

    await context.handle();
    for (const job of sinkJobs()) {
      await runSink(job);
    }

    expect(recorded()).toEqual(["done"]);
  });

  it("is done when no output is fed by a Flow and a Node completed", async () => {
    context.launch.pipeline.outputs = new Map();
    doubles.execute.mockResolvedValue(returns({}));
    await kicked();

    await context.handle();

    expect(recorded()).toEqual(["done"]);
  });

  it("is an error when no output is fed by a Flow and no Node completed", async () => {
    context.launch.pipeline.outputs = new Map();
    context.inputs.length = 0;
    await kicked();

    const result = await context.handle();

    expect(result).toBe(NodeJobResult.NODE_INPUTS_NOT_READY_YET);
    expect(recorded()).toEqual(["error"]);
    expect(await liveState.errors(context.launch._id)).toEqual([
      NOTHING_RAN_ERROR,
    ]);
  });

  it("ends once when its last two jobs end together", async () => {
    await kicked(["job-test", "job-a", "job-b"]);
    await context.handle();
    await liveState.jobEnded(context.launch._id, sinkJobs()[0]);

    await Promise.all([runSink("job-a"), runSink("job-b")]);
    // the one that found the Node held left a retry
    for (const job of sinkJobs().slice(1)) {
      await runSink(job);
    }

    expect(recorded()).toEqual(["done"]);
  });

  it("is finished for its callers, without the output that never came", async () => {
    context.launch.awaitedOutputs = ["result", "summary"];
    doubles.execute.mockResolvedValueOnce(returns({ result: { ok: true } }));
    await kicked();
    await context.handle();
    doubles.execute.mockResolvedValue(returns({}));
    await runSink(sinkJobs()[0]);

    const seen = await waitForLaunch(context.launch._id, { timeout: 1_000 });

    expect(seen).toMatchObject({
      status: "finished",
      outputs: new Map([["result", { ok: true }]]),
    });
  });
});

describe("a Launch with work left or lost", () => {
  it("runs on while a retry waits for a held Node", async () => {
    await kicked();
    await liveState.nodeStarted(context.launch._id, "echo_node", "other-run");

    const result = await context.handle();

    expect(result).toBe(NodeJobResult.NODE_IS_PROCESSING_NOW_ALREADY);
    expect(await liveState.nothingLeft(context.launch._id)).toBe(false);
    expect(recorded()).toEqual([]);
  });

  it("is not done when the next Node could not be planned", async () => {
    doubles.plans.regular.mockRejectedValue(new Error("queue down"));
    await kicked();

    await context.handle().catch(() => {});
    const again = await context.handle();

    expect(again).toBe(NodeJobResult.NODE_HAS_BEEN_PROCESSED_ALREADY);
    expect(await liveState.nothingLeft(context.launch._id)).toBe(false);
    expect(recorded()).toEqual([]);
  });

  it("is not done when the queue failed its job as stalled", async () => {
    await kicked();
    context.job.attemptsMade = 1;

    await processNodeError(
      context.nodeJob,
      new Error("job stalled more than allowable limit"),
      context.job as unknown as Job
    );

    expect(await liveState.nothingLeft(context.launch._id)).toBe(false);
    expect(recorded()).toEqual([]);
  });

  it("keeps the old rule when its jobs are not listed", async () => {
    doubles.execute.mockResolvedValue(returns({}));

    await context.run();

    expect(await liveState.nothingLeft(context.launch._id)).toBe(false);
    expect(recorded()).toEqual([]);
  });

  it("does not end again after it was interrupted", async () => {
    await kicked();
    await liveState.interrupt(context.launch._id, "user", EXECUTION_TIME);

    await context.handle();

    expect(recorded()).not.toContain("done");
    expect(await liveState.errors(context.launch._id)).toEqual([]);
  });
});

describe("the sweep of a quiet Launch", () => {
  const LATER = new Date(EXECUTION_TIME.getTime() + 3 * HOUR);

  it("records what the rule says when only the record was lost", async () => {
    await kicked();
    await context.handle();
    const claim = spyOnLiveState("claimEnd").mockRejectedValue(
      new Error("worker died")
    );
    doubles.execute.mockResolvedValue(returns({}));
    await runSink(sinkJobs()[0]);
    claim.mockRestore();
    const lost = recorded();
    vi.setSystemTime(LATER);
    await liveState.leaveScope("scope_test", context.launch._id);

    const ended = await abandonLaunch(context.launch._id, LATER);

    expect(lost).toEqual([]);
    expect(ended).toBe(true);
    expect(recorded()).toEqual(["done"]);
    // at its last sign of activity, not when the sweep ran
    const [row] = doubles.metrics.launchRuns.mock.calls[0];
    expect((row as { finishedAt: Date }).finishedAt.getTime()).toBeLessThan(
      EXECUTION_TIME.getTime() + 60_000
    );
  });

  it("ends one with a job still listed as an error", async () => {
    await kicked(["job-lost"]);
    vi.setSystemTime(LATER);

    const ended = await abandonLaunch(context.launch._id, LATER);

    expect(ended).toBe(true);
    expect(recorded()).toEqual(["error"]);
  });
});
