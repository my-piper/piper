import {
  doubles,
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { liveStore, spyOnLiveState } from "../../helpers/live-state";
import { nodeExecutionFixture } from "../../helpers/node-execution";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { toInstance } from "utils/transform";
import { NodeFlow } from "models/node-flow";
import { NodeJobResult } from "types/node";
import { NodeExecution } from "enums/node-execution";
import { DelayedError } from "bullmq";
import type { Job } from "app/queue";
import { processNode } from "jobs/process-node/process-node-handler";
import { processNodeError } from "jobs/process-node/process-node-error";
import { LaunchLiveState } from "packages/launches/live-state/live-state";
import { retryJobId } from "packages/nodes/retry-node";
import { hasFinished } from "../../helpers/finished";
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
      prepare: () => liveState.interrupt(context.launch._id, "user"),
    },
    {
      name: "already processed node",
      result: NodeJobResult.NODE_HAS_BEEN_PROCESSED_ALREADY,
      prepare: () =>
        liveState.nodeCompleted(
          context.launch,
          "echo_node",
          {
            processed: true,
          },
          null
        ),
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
      {
        launch: context.launch._id,
        node: "echo_node",
        runJob: "job-test",
        iteration: 0,
      },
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

describe("a run that lost its lock while it ran", () => {
  const { _id } = launchFixture();

  // the events the launch room got, besides the heartbeats
  const nodeEvents = () =>
    doubles.notify.mock.calls
      .map(([, event]) => event)
      .filter((event) => event !== "launch_heartbeat");

  beforeEach(async () => {
    await context.store();
    // the first renewal finds the lock; the later ones fail, as in a stall
    spyOnLiveState("nodeBeats")
      .mockResolvedValueOnce(true)
      .mockResolvedValue(false);
  });

  it.each([
    {
      outcome: "completion",
      result: { __type: "next", outputs: { result: { count: 1 } } },
      takeOver: () => liveState.nodeStarted(_id, "echo_node", "run-2"),
      holder: true,
    },
    {
      outcome: "repeat",
      result: { __type: "repeat", state: { page: 2 }, delay: 5000 },
      takeOver: () => liveState.nodeStarted(_id, "echo_node", "run-2"),
      holder: true,
    },
    {
      outcome: "error",
      result: { __type: "unknown" },
      takeOver: () => liveState.nodeStarted(_id, "echo_node", "run-2"),
      holder: true,
    },
    {
      outcome: "completion (lock free)",
      result: { __type: "next", outputs: { result: { count: 1 } } },
      takeOver: async () => null,
      holder: false,
    },
  ])(
    "drops its $outcome and plans a retry",
    async ({ result, takeOver, holder }) => {
      doubles.execute.mockImplementation(async () => {
        // the lock lapses during the run, and maybe another run takes it
        await vi.advanceTimersByTimeAsync(21_000);
        await takeOver();
        return { result, logs: [] };
      });

      const returned = await context.handle();

      expect(returned).toBe(NodeJobResult.NODE_LOCK_LOST);
      expect({
        status: await liveState.status(_id, "echo_node"),
        processed: await liveState.isProcessed(_id, "echo_node"),
        state: await liveState.state(_id, "echo_node"),
        outputs: await liveState.nodeOutputs(_id, "echo_node"),
        finished: await hasFinished(context.launch),
        errors: await liveState.errors(_id),
        processing: await liveState.isProcessing(_id, "echo_node"),
      }).toEqual({
        status: { state: "running" },
        processed: false,
        state: null,
        outputs: null,
        finished: false,
        errors: [],
        processing: holder,
      });
      expect(nodeEvents()).toEqual(["node_running"]);
      expect(doubles.plans.regular).not.toHaveBeenCalled();
      expect(doubles.plans.rapid).toHaveBeenCalledExactlyOnceWith(
        { launch: _id, node: "echo_node", runJob: "job-test", iteration: 0 },
        expect.objectContaining({
          delay: 10_000,
          jobId: expect.stringMatching(new RegExp(`^${_id}-echo_node-retry-`)),
        })
      );
      expect(doubles.plans.output).not.toHaveBeenCalled();
      expect(context.job.moveToDelayed).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it("hands the run it runs again on to its retry", async () => {
    Object.assign(context.nodeJob, { runJob: "job-first", iteration: 2 });
    doubles.execute.mockImplementation(async () => {
      await vi.advanceTimersByTimeAsync(21_000);
      return { result: { __type: "next", outputs: {} }, logs: [] };
    });

    await context.handle();

    expect(doubles.execute.mock.calls[0][2]).toMatchObject({
      run: { job: "job-first", iteration: 2 },
    });
    expect(doubles.plans.rapid).toHaveBeenCalledExactlyOnceWith(
      { launch: _id, node: "echo_node", runJob: "job-first", iteration: 2 },
      expect.objectContaining({ delay: 10_000 })
    );
  });

  it("applies the outcome of a run that kept its lock", async () => {
    doubles.execute.mockImplementation(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
      return { result: { __type: "next" }, logs: [] };
    });

    const returned = await context.handle();

    expect(returned).toBe(NodeJobResult.NODE_PROCESSED);
    expect(await liveState.status(_id, "echo_node")).toEqual({
      state: "done",
    });
    expect(doubles.plans.rapid).not.toHaveBeenCalled();
  });
});

describe("the failure of a run, as the queue reports it later", () => {
  const { _id } = launchFixture();

  it.each([
    {
      later: "a later run completed the node",
      run: async () => {
        await liveState.nodeStarted(_id, "echo_node", "run-2");
        await liveState.nodeCompleted(
          context.launch,
          "echo_node",
          { processed: true },
          "run-2"
        );
        await liveState.nodeStopped(_id, "echo_node", "run-2");
      },
      status: { state: "done" },
    },
    {
      later: "no later run took the node",
      run: async () => null,
      status: expect.objectContaining({ state: "error" }),
    },
  ])("keeps the node as it is when $later", async ({ run, status }) => {
    await context.store();
    doubles.execute.mockResolvedValue({
      result: { __type: "unknown" },
      logs: [],
    });
    const error = await context.handle().catch((e: unknown) => e);
    await run();

    await processNodeError(
      context.nodeJob,
      error as Error,
      context.job as unknown as Job
    );

    expect(await liveState.status(_id, "echo_node")).toEqual(status);
  });
});

describe("a node that repeats (#622)", () => {
  const { _id } = launchFixture();
  const trigger = () => ({ ...context.job, id: "job-trigger" });
  const handleAs = (job: object) =>
    processNode(context.nodeJob, job as unknown as Job);
  // the inputs each run of the node got
  const runInputs = () =>
    doubles.execute.mock.calls.map(([, , payload]) => payload.inputs);
  // the retry planned by the job that met the running node
  const retryJobOf = () => {
    const [[, options]] = doubles.plans.rapid.mock.calls;
    return (options as { jobId: string }).jobId;
  };

  beforeEach(async () => {
    await context.store();
    doubles.execute.mockResolvedValueOnce({
      result: { __type: "repeat", delay: 5000, state: { page: 2 } },
      logs: [],
    });
    await expect(context.handle()).rejects.toBeInstanceOf(DelayedError);
    doubles.execute.mockClear();
  });

  it("does not run for another job before its repeat", async () => {
    const result = await handleAs(trigger());

    expect(result).toBe(NodeJobResult.NODE_REPEAT_PENDING);
    expect(doubles.execute).not.toHaveBeenCalled();
    expect(doubles.plans.regular).not.toHaveBeenCalled();
    expect(doubles.plans.rapid).not.toHaveBeenCalled();
    expect(await liveState.repeatJob(_id, "echo_node")).toBe("job-test");
    expect(await liveState.isProcessing(_id, "echo_node")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("repeats with the inputs written for the other job", async () => {
    // an upstream completion writes the input and plans the node again
    await liveState.nodeCompleted(
      context.launch,
      "sink_node",
      {
        processed: true,
        inputs: [{ node: "echo_node", input: "count", value: 5 }],
        rerun: ["echo_node"],
      },
      null
    );
    await handleAs(trigger());
    doubles.execute.mockResolvedValue({
      result: { __type: "next" },
      logs: [],
    });

    const result = await context.handle();

    expect(result).toBe(NodeJobResult.NODE_PROCESSED);
    expect(runInputs()).toEqual([{ enabled: false, count: 5, text: "" }]);
    expect(await liveState.repeatJob(_id, "echo_node")).toBeNull();
  });

  it("runs for another job once it completed", async () => {
    doubles.execute.mockResolvedValue({
      result: { __type: "next" },
      logs: [],
    });
    await context.handle();
    // an upstream completion makes the node run again
    await liveState.nodeCompleted(
      context.launch,
      "sink_node",
      { processed: true, rerun: ["echo_node"] },
      null
    );

    const result = await handleAs(trigger());

    expect(result).toBe(NodeJobResult.NODE_PROCESSED);
    expect(doubles.execute).toHaveBeenCalledTimes(2);
  });

  it("lets another job wait for its run in flight, then meet the repeat", async () => {
    let met: unknown;
    doubles.execute.mockImplementation(async () => {
      met = await handleAs(trigger());
      return {
        result: { __type: "repeat", delay: 5000, state: { page: 3 } },
        logs: [],
      };
    });

    await expect(context.handle()).rejects.toBeInstanceOf(DelayedError);
    const retry = await handleAs({ ...context.job, id: retryJobOf() });

    expect(met).toBe(NodeJobResult.NODE_IS_PROCESSING_NOW_ALREADY);
    expect(retry).toBe(NodeJobResult.NODE_REPEAT_PENDING);
    expect(doubles.execute).toHaveBeenCalledOnce();
    expect(await liveState.state(_id, "echo_node")).toEqual({ page: 3 });
  });

  it("repeats from the retry its job planned instead of running", async () => {
    await liveState.nodeStarted(_id, "echo_node", "run-other", "job-test");

    const result = await context.handle();
    await liveState.nodeStopped(_id, "echo_node", "run-other");
    const other = await handleAs(trigger());
    const retry = await handleAs({
      ...context.job,
      id: retryJobId(_id, "echo_node", "run-other"),
    });

    expect(result).toBe(NodeJobResult.NODE_IS_PROCESSING_NOW_ALREADY);
    expect(other).toBe(NodeJobResult.NODE_REPEAT_PENDING);
    expect(retry).toBe(NodeJobResult.NODE_PROCESSED);
    expect(runInputs()).toHaveLength(1);
    expect(doubles.execute).toHaveBeenCalledWith(
      expect.any(String),
      "run",
      expect.objectContaining({ state: { page: 2 } }),
      expect.anything()
    );
  });
});
