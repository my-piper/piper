import {
  doubles,
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { spyOnLiveState } from "../../helpers/live-state";
import { nodeExecutionFixture } from "../../helpers/node-execution";
import { EXECUTION_TIME } from "../../fixtures/launch";
import { DelayedError } from "bullmq";
import { toInstance } from "utils/transform";
import { Pipeline, PipelineOutput } from "models/pipeline";
import { NodeJobResult } from "types/node";
import { hasFinished } from "../../helpers/finished";
import { beforeEach, describe, expect, it, vi } from "vitest";

let context: ReturnType<typeof nodeExecutionFixture>;

beforeEach(() => {
  resetExecutionDoubles();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  context = nodeExecutionFixture();
});

describe("node results and scheduling", () => {
  const json = JSON.stringify({ enabled: false, count: 0 }, null, "  ");

  it("marks the node done and persists its outputs", async () => {
    const result = await context.run();

    expect(result).toBe(NodeJobResult.NODE_PROCESSED);
    expect(await liveState.status(context.launch._id, "echo_node")).toEqual({
      state: "done",
    });
    expect(
      await liveState.nodeOutputs(context.launch._id, "echo_node")
    ).toEqual({ result: json });
    expect(await liveState.isProcessed(context.launch._id, "echo_node")).toBe(
      true
    );
    expect(await liveState.isProcessing(context.launch._id, "echo_node")).toBe(
      false
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it("fills the downstream input, resets its state, and plans it", async () => {
    const { _id } = context.launch;
    await context.store();
    await liveState.nodeRepeats(
      _id,
      "sink_node",
      "earlier",
      {
        dueAt: 1,
        state: { page: 2 },
        progress: { total: 2, processed: 1 },
      },
      null
    );
    await liveState.nodeCompleted(
      context.launch,
      "sink_node",
      {
        processed: true,
      },
      null
    );

    await context.run();

    expect(
      await liveState.inputs(
        _id,
        "sink_node",
        context.launch.pipeline.nodes.get("sink_node").inputs
      )
    ).toEqual({ value: json });
    expect(await liveState.isFlowDone(_id, "sink_node", "result_flow")).toBe(
      true
    );
    expect(await liveState.status(_id, "sink_node")).toBeNull();
    expect(await liveState.state(_id, "sink_node")).toBeNull();
    expect(await liveState.progress(_id, "sink_node")).toBeNull();
    expect(await liveState.isProcessed(_id, "sink_node")).toBe(false);
    expect(doubles.plans.regular).toHaveBeenCalledExactlyOnceWith(
      { launch: context.launch._id, node: "sink_node" },
      { delay: 1000, jobId: expect.stringMatching(/^node-/) }
    );
  });

  it("publishes the pipeline output, finishes the launch, and notifies", async () => {
    await context.run();

    expect(await liveState.output(context.launch, "result")).toBe(json);
    expect(await hasFinished(context.launch)).toBe(true);
    expect(doubles.plans.output).toHaveBeenCalledWith({
      launch: context.launch._id,
      output: "result",
      artefact: expect.any(String),
    });
    expect(doubles.metrics.finished).toHaveBeenCalledWith({
      launch: context.launch._id,
      finishedAt: EXECUTION_TIME,
      fromStart: 5,
    });
    expect((await liveState.scopeQueue("scope_test", 10)).waiting).toBe(0);
    expect(await liveState.interruptedAt(context.launch._id)).toBeNull();
    expect(doubles.notify).toHaveBeenCalledWith(
      "user:user-test",
      "pipeline_done",
      expect.objectContaining({ launch: context.launch._id })
    );
  });

  it("keeps the launch running while an output fed by two flows is the only one filled", async () => {
    context.launch.pipeline.outputs = toInstance(
      {
        outputs: {
          result: {
            type: "json",
            flows: {
              result_flow: { from: "echo_node", output: "result" },
              late_flow: { from: "sink_node", output: "result" },
            },
          },
          summary: {
            type: "json",
            flows: { summary_flow: { from: "sink_node", output: "summary" } },
          },
        },
      },
      Pipeline
    ).outputs;
    await context.store();
    await liveState.nodeCompleted(
      context.launch,
      "sink_node",
      {
        processed: true,
        pipelineOutputs: { result: json },
      },
      null
    );

    await context.run();

    expect(await liveState.output(context.launch, "result")).toBe(json);
    expect(await hasFinished(context.launch)).toBe(false);
    expect(doubles.metrics.finished).not.toHaveBeenCalled();
    expect((await liveState.scopeQueue("scope_test", 10)).waiting).toBe(1);
  });

  it("finishes the launch when an output without flows stays empty", async () => {
    context.launch.pipeline.outputs.set(
      "unused",
      toInstance({ type: "string" }, PipelineOutput)
    );

    await context.run();

    expect(doubles.metrics.finished).toHaveBeenCalledWith({
      launch: context.launch._id,
      finishedAt: EXECUTION_TIME,
      fromStart: 5,
    });
    expect((await liveState.scopeQueue("scope_test", 10)).waiting).toBe(0);
  });

  describe("a Child Launch awaiting some outputs", () => {
    // the result output from echo_node, a summary from sink_node
    function awaiting(awaitedOutputs?: string[]) {
      context.launch.pipeline.outputs = toInstance(
        {
          outputs: {
            result: {
              type: "json",
              flows: { result_flow: { from: "echo_node", output: "result" } },
            },
            summary: {
              type: "json",
              flows: { summary_flow: { from: "sink_node", output: "summary" } },
            },
          },
        },
        Pipeline
      ).outputs;
      context.launch.awaitedOutputs = awaitedOutputs;
    }

    it("finishes on them, records done and stops its remaining nodes", async () => {
      awaiting(["result"]);

      await context.run();

      expect(await hasFinished(context.launch)).toBe(true);
      expect(doubles.metrics.launchRuns).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ status: "done" })
      );
      expect((await liveState.scopeQueue("scope_test", 10)).waiting).toBe(0);
      expect(await liveState.interruptedAt(context.launch._id)).toEqual(
        EXECUTION_TIME
      );
      expect(await liveState.interruptCause(context.launch._id)).toBe(
        "outputs_awaited"
      );
      expect(doubles.plans.interrupted).toHaveBeenCalledExactlyOnceWith({
        launch: context.launch._id,
      });
      expect(
        await liveState.markRunRecorded(context.launch._id, "interrupted")
      ).toBe(false);
    });

    it("keeps running without them, as every fed output is awaited", async () => {
      awaiting(undefined);

      await context.run();

      expect(await hasFinished(context.launch)).toBe(false);
      expect(doubles.metrics.launchRuns).not.toHaveBeenCalled();
      expect(await liveState.interruptedAt(context.launch._id)).toBeNull();
    });

    it("is not finished by an output it does not await", async () => {
      awaiting(["summary"]);

      await context.run();

      expect(await liveState.output(context.launch, "result")).toBe(json);
      expect(await hasFinished(context.launch)).toBe(false);
      expect(doubles.metrics.finished).not.toHaveBeenCalled();
    });
  });

  it("saves repeat state/progress and delays the same job without completing it", async () => {
    doubles.execute.mockResolvedValue({
      result: {
        __type: "repeat",
        delay: 2500,
        state: { page: 2 },
        progress: { total: 10, processed: 2 },
      },
      logs: [],
    });

    await expect(context.run()).rejects.toBeInstanceOf(DelayedError);

    expect(context.job.moveToDelayed).toHaveBeenCalledExactlyOnceWith(
      EXECUTION_TIME.getTime() + 2500
    );
    const { _id } = context.launch;
    expect(await liveState.state(_id, "echo_node")).toEqual({ page: 2 });
    expect(await liveState.progress(_id, "echo_node")).toEqual({
      total: 10,
      processed: 2,
    });
    expect(await liveState.dueAt(_id, "echo_node", "job-test")).toBe(
      EXECUTION_TIME.getTime() + 2500
    );
    expect(doubles.plans.regular).not.toHaveBeenCalled();
    expect(doubles.metrics.finished).not.toHaveBeenCalled();
    expect(await liveState.isProcessed(_id, "echo_node")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps repeat state/progress even when recording the run fails, and tells progress first", async () => {
    const failure = new Error("live state unavailable");
    spyOnLiveState("addInvocation").mockRejectedValue(failure);
    doubles.execute.mockResolvedValue({
      result: {
        __type: "repeat",
        state: { page: 3 },
        progress: { total: 10, processed: 3 },
      },
      logs: [],
    });

    await expect(context.run()).rejects.toBe(failure);

    const { _id } = context.launch;
    expect(await liveState.state(_id, "echo_node")).toEqual({ page: 3 });
    expect(await liveState.progress(_id, "echo_node")).toEqual({
      total: 10,
      processed: 3,
    });
    expect(context.job.moveToDelayed).not.toHaveBeenCalled();
    expect(
      doubles.notify.mock.calls
        .map(([, event]) => event)
        .filter(
          (event) => event.startsWith("node_") && event !== "node_running"
        )
    ).toEqual(["node_progress", "node_gonna_repeat"]);
  });

  it("uses the default repeat delay when it is omitted", async () => {
    doubles.execute.mockResolvedValue({
      result: { __type: "repeat" },
      logs: [],
    });

    await expect(context.run()).rejects.toBeInstanceOf(DelayedError);

    expect(context.job.moveToDelayed).toHaveBeenCalledExactlyOnceWith(
      EXECUTION_TIME.getTime() + 1000
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it("supports looping NextNode results, input resets, explicit kicks, and custom delay", async () => {
    doubles.execute.mockResolvedValue({
      result: {
        __type: "next",
        behavior: "loop",
        reset: { inputs: ["enabled"] },
        kicks: ["sink_node"],
        delay: 250,
      },
      logs: [],
    });

    const result = await context.run();

    expect(result).toBe(NodeJobResult.NODE_PROCESSED);
    expect(
      await liveState.inputs(
        context.launch._id,
        "echo_node",
        context.launch.pipeline.nodes.get("echo_node").inputs
      )
    ).toEqual({ count: 0, text: "" });
    expect(await liveState.isProcessed(context.launch._id, "echo_node")).toBe(
      false
    );
    expect(doubles.plans.regular).toHaveBeenCalledExactlyOnceWith(
      { launch: context.launch._id, node: "sink_node" },
      { delay: 250, jobId: expect.stringMatching(/^node-/) }
    );
    expect(doubles.metrics.finished).not.toHaveBeenCalled();
  });

  it("queues artefact saving only when a bucket is selected", async () => {
    context.launch.launchRequest.options = { bucket: "artefacts" };

    await context.run();

    expect(doubles.plans.artefacts).toHaveBeenCalledExactlyOnceWith({
      launch: context.launch._id,
      node: "echo_node",
      artefacts: expect.any(String),
    });
  });

  it("keeps the node done and plans downstream when queueing the artefact save fails", async () => {
    context.launch.launchRequest.options = { bucket: "artefacts" };
    doubles.plans.artefacts.mockRejectedValue(new Error("queue down"));

    const result = await context.run();

    expect(result).toBe(NodeJobResult.NODE_PROCESSED);
    expect(await liveState.status(context.launch._id, "echo_node")).toEqual({
      state: "done",
    });
    expect(doubles.plans.regular).toHaveBeenCalledExactlyOnceWith(
      { launch: context.launch._id, node: "sink_node" },
      { delay: 1000, jobId: expect.stringMatching(/^node-/) }
    );
    expect(doubles.plans.output).toHaveBeenCalledWith({
      launch: context.launch._id,
      output: "result",
      artefact: expect.any(String),
    });
    expect(doubles.notify).toHaveBeenCalledWith(
      expect.anything(),
      "node_done",
      expect.anything()
    );
  });

  it("sends launch-room events but no user toast when notifications are disabled", async () => {
    context.launch.options.notify = false;
    const launchRoom = `launch:${context.launch._id}`;

    await context.run();

    const sent = (room: string) =>
      doubles.notify.mock.calls
        .filter(([to]) => to === room)
        .map(([, event]) => event);
    expect(sent("user:user-test")).toEqual(["launch_ended"]);
    expect(sent(launchRoom)).toEqual(
      expect.arrayContaining(["launch_heartbeat", "node_running", "node_done"])
    );
  });
});
