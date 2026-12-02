import {
  doubles,
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { liveStore, spyOnLiveState } from "../../helpers/live-state";
import { nodeExecutionFixture } from "../../helpers/node-execution";
import { EXECUTION_TIME } from "../../fixtures/launch";
import { toInstance } from "utils/transform";
import { NodeFlow } from "models/node-flow";
import { NodeJobResult } from "types/node";
import { NodeExecution } from "enums/node-execution";
import { DelayedError } from "bullmq";
import type { Job } from "app/queue";
import { processNode } from "jobs/process-node/process-node-handler";
import { LaunchLiveState } from "packages/launches/live-state/live-state";
import { beforeEach, describe, expect, it, vi } from "vitest";

let context: ReturnType<typeof nodeExecutionFixture>;

beforeEach(() => {
  resetExecutionDoubles();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  context = nodeExecutionFixture();
});

describe("node readiness and duplicate execution", () => {
  it.each([
    {
      name: "interrupted launch",
      result: NodeJobResult.LAUNCH_INTERRUPTED,
      prepare: () => liveState.interrupt(context.launch._id),
    },
    {
      name: "already processed node",
      result: NodeJobResult.NODE_HAS_BEEN_PROCESSED_ALREADY,
      prepare: () =>
        liveState.nodeCompleted(context.launch, "echo_node", {
          processed: true,
        }),
    },
    {
      name: "missing launch",
      result: NodeJobResult.LAUNCH_NOT_FOUND,
      prepare: () => liveStore.clear(),
    },
    {
      name: "missing node",
      result: NodeJobResult.NODE_NOT_FOUND_IN_WORKFLOW,
      prepare: async () => {
        context.launch.pipeline.nodes.delete("echo_node");
        await context.store();
      },
    },
    {
      name: "excluded node",
      result: NodeJobResult.NODE_IN_NOT_INCLUSIVE,
      prepare: async () => {
        context.launch.launchRequest.inclusive = { nodes: ["sink_node"] };
        await context.store();
      },
    },
    {
      name: "missing required input",
      result: NodeJobResult.NODE_INPUTS_NOT_READY_YET,
      prepare: async () => {
        liveStore.clear();
        context.inputs.splice(0, 1);
        await context.store();
      },
    },
    {
      name: "already running node",
      result: NodeJobResult.NODE_IS_PROCESSING_NOW_ALREADY,
      prepare: () =>
        liveState.nodeStarted(context.launch._id, "echo_node", "run-1"),
    },
  ])(
    "skips a $name without starting execution",
    async ({ prepare, result }) => {
      await context.store();
      await prepare();
      const status = await liveState.status(context.launch._id, "echo_node");

      const actual = await context.handle();

      expect(actual).toBe(result);
      expect(doubles.execute).not.toHaveBeenCalled();
      expect(await liveState.status(context.launch._id, "echo_node")).toEqual(
        status
      );
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it.each([undefined, "wait"])(
    "waits for an unfinished %s upstream flow",
    async (mode) => {
      context.launch.pipeline.flows.set(
        "upstream",
        toInstance(
          {
            from: "sink_node",
            output: "result",
            to: "echo_node",
            input: "enabled",
            mode,
          },
          NodeFlow
        )
      );

      const result = await context.run();

      expect(result).toBe(NodeJobResult.NODE_FLOWS_NOT_READY_YET);
      expect(doubles.execute).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      expect(doubles.notify).toHaveBeenCalledWith(
        `launch:${context.launch._id}`,
        "node_not_ready",
        expect.objectContaining({ node: "echo_node" })
      );
    }
  );

  it("tells clients a node lacks a required input", async () => {
    context.inputs.splice(0, 1);

    const result = await context.run();

    expect(result).toBe(NodeJobResult.NODE_INPUTS_NOT_READY_YET);
    expect(doubles.notify).toHaveBeenCalledWith(
      `launch:${context.launch._id}`,
      "node_not_ready",
      expect.objectContaining({ node: "echo_node" })
    );
  });

  it.each([
    { mode: "move", flowMode: "move", inclusive: [] },
    { mode: "inclusive", flowMode: "wait", inclusive: ["echo_node"] },
  ])(
    "allows a $mode node without waiting for its upstream flow",
    async ({ flowMode, inclusive }) => {
      context.launch.pipeline.flows.set(
        "upstream",
        toInstance(
          {
            from: "sink_node",
            output: "result",
            to: "echo_node",
            input: "enabled",
            mode: flowMode,
          },
          NodeFlow
        )
      );
      context.launch.launchRequest.inclusive = { nodes: inclusive };
      const flowDone = spyOnLiveState("isFlowDone");

      const result = await context.run();

      expect(result).toBe(NodeJobResult.NODE_PROCESSED);
      expect(flowDone).not.toHaveBeenCalled();
      expect(doubles.execute).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    }
  );
});

describe("a node another run holds", () => {
  const retryId = () => `${context.launch._id}-echo_node-retry-run-1`;

  beforeEach(async () => {
    context.launch.pipeline.nodes.get("echo_node").execution =
      NodeExecution.protracted;
    await context.store();
    await liveState.nodeStarted(context.launch._id, "echo_node", "run-1");
  });

  it("plans one retry of the node on its queue, due in 10 s", async () => {
    const result = await context.handle();

    expect(result).toBe(NodeJobResult.NODE_IS_PROCESSING_NOW_ALREADY);
    expect(doubles.plans.protracted).toHaveBeenCalledExactlyOnceWith(
      { launch: context.launch._id, node: "echo_node" },
      {
        delay: 10_000,
        jobId: retryId(),
        removeOnComplete: true,
        removeOnFail: true,
      }
    );
    expect(doubles.execute).not.toHaveBeenCalled();
    expect(await liveState.activity([context.launch._id])).toEqual(
      new Map([
        [
          context.launch._id,
          expect.objectContaining({
            activeUntil: EXECUTION_TIME.getTime() + 10_000 + 30_000,
          }),
        ],
      ])
    );
  });

  it("delays the retry itself while the same run still holds the node", async () => {
    context.job.id = retryId();

    await expect(context.handle()).rejects.toBeInstanceOf(DelayedError);

    expect(context.job.moveToDelayed).toHaveBeenCalledExactlyOnceWith(
      EXECUTION_TIME.getTime() + 10_000
    );
    expect(doubles.plans.protracted).not.toHaveBeenCalled();
    expect(doubles.execute).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("plans a retry of its own when the retry meets another run", async () => {
    context.job.id = `${context.launch._id}-echo_node-retry-run-0`;

    const result = await context.handle();

    expect(result).toBe(NodeJobResult.NODE_IS_PROCESSING_NOW_ALREADY);
    expect(context.job.moveToDelayed).not.toHaveBeenCalled();
    expect(doubles.plans.protracted).toHaveBeenCalledExactlyOnceWith(
      { launch: context.launch._id, node: "echo_node" },
      expect.objectContaining({ jobId: retryId() })
    );
  });

  it("runs the node from the retry once the holder released it", async () => {
    context.job.id = retryId();
    await liveState.nodeStopped(context.launch._id, "echo_node", "run-1");

    const result = await context.handle();

    expect(result).toBe(NodeJobResult.NODE_PROCESSED);
    expect(doubles.execute).toHaveBeenCalledOnce();
    expect(doubles.plans.protracted).not.toHaveBeenCalled();
    expect(await liveState.isProcessing(context.launch._id, "echo_node")).toBe(
      false
    );
  });

  it("stays held while the outcome of the run is applied", async () => {
    await liveState.nodeStopped(context.launch._id, "echo_node", "run-1");
    const concurrent = { ...context.job, id: "job-concurrent" };
    const complete = LaunchLiveState.prototype.nodeCompleted;
    let met: unknown;
    spyOnLiveState("nodeCompleted").mockImplementation(async function (
      this: LaunchLiveState,
      ...args
    ) {
      // a job that comes after the run, before its completion is written
      met = await processNode(context.nodeJob, concurrent as unknown as Job);
      return complete.apply(this, args);
    });
    doubles.execute.mockResolvedValue({
      result: { __type: "next" },
      logs: [],
    });

    const result = await context.handle();

    expect(result).toBe(NodeJobResult.NODE_PROCESSED);
    expect(met).toBe(NodeJobResult.NODE_IS_PROCESSING_NOW_ALREADY);
    expect(doubles.execute).toHaveBeenCalledOnce();
    expect(doubles.plans.protracted).toHaveBeenCalledExactlyOnceWith(
      { launch: context.launch._id, node: "echo_node" },
      expect.objectContaining({ delay: 10_000 })
    );
    expect(await liveState.isProcessing(context.launch._id, "echo_node")).toBe(
      false
    );
  });

  it("does not run the node when its lock lapsed before the run", async () => {
    await liveState.nodeStopped(context.launch._id, "echo_node", "run-1");
    spyOnLiveState("nodeBeats").mockResolvedValue(false);

    const result = await context.handle();

    expect(result).toBe(NodeJobResult.NODE_IS_PROCESSING_NOW_ALREADY);
    expect(doubles.execute).not.toHaveBeenCalled();
    expect(doubles.plans.protracted).toHaveBeenCalledExactlyOnceWith(
      { launch: context.launch._id, node: "echo_node" },
      expect.objectContaining({
        delay: 10_000,
        jobId: expect.stringMatching(
          new RegExp(`^${context.launch._id}-echo_node-retry-`)
        ),
      })
    );
    expect(await liveState.isProcessing(context.launch._id, "echo_node")).toBe(
      false
    );
    expect(vi.getTimerCount()).toBe(0);
  });
});
