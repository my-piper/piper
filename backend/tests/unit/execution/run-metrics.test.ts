import {
  doubles,
  liveState,
  liveStore,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { nodeExecutionFixture } from "../../helpers/node-execution";
import { spyOnLiveState } from "../../helpers/live-state";
import { EXECUTION_TIME } from "../../fixtures/launch";
import type { Job } from "app/queue";
import { toInstance } from "utils/transform";
import type { LaunchCalledVia } from "models/launch";
import { FatalError, UserError } from "types/errors";
import { processNodeError } from "jobs/process-node/process-node-error";
import { ARCHIVE_DELAY } from "packages/launches/archive-launch";
import {
  recordLaunchRun,
  recordNodeExecution,
} from "packages/launches/run-metrics";
import { ExecutionError } from "packages/deno/classes";
import { LaunchEndedEvent } from "models/events";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import { NodeJobResult } from "types/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

const NOW = EXECUTION_TIME.getTime();

let context: ReturnType<typeof nodeExecutionFixture>;

function withJobTiming(timestamp: number, delay?: number) {
  Object.assign(context.job, { timestamp, opts: { attempts: 3, delay } });
}

function executeFor(ms: number, result: object) {
  doubles.execute.mockImplementation(async () => {
    vi.advanceTimersByTime(ms);
    return { result, logs: [] };
  });
}

beforeEach(async () => {
  resetExecutionDoubles();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  context = nodeExecutionFixture();
  await context.store();
});

function dueAt() {
  return liveState.dueAt(context.launch._id, "echo_node", context.job.id);
}

describe("node run metrics", () => {
  it("records a finished run with wait and execution time", async () => {
    withJobTiming(NOW - 1500, 500);
    executeFor(250, { __type: "next", outputs: {} });

    await context.run();

    expect(doubles.metrics.nodeRuns).toHaveBeenCalledExactlyOnceWith({
      startedAt: EXECUTION_TIME,
      launch: context.launch._id,
      project: "project-test",
      pipeline: context.launch.pipeline.name,
      node: "echo_node",
      launchedBy: "user-test",
      execution: "rapid",
      attempt: 0,
      result: "done",
      waitMs: 1000,
      durationMs: 250,
    });
  });

  it("records a repeat and measures the next wait from the repeat time", async () => {
    withJobTiming(NOW);
    executeFor(100, { __type: "repeat", delay: 2000 });

    await expect(context.run()).rejects.toThrow();

    expect(doubles.metrics.nodeRuns).toHaveBeenCalledWith(
      expect.objectContaining({ result: "repeat", durationMs: 100 })
    );
    expect(await dueAt()).toBe(NOW + 100 + 2000);
  });

  it("measures the wait from a stored due time", async () => {
    withJobTiming(NOW - 60_000);
    await liveState.nodeRepeats(
      context.launch._id,
      "echo_node",
      context.job.id,
      {
        dueAt: NOW - 300,
      },
      null
    );

    await context.run();

    expect(doubles.metrics.nodeRuns).toHaveBeenCalledWith(
      expect.objectContaining({ result: "done", waitMs: 300 })
    );
  });

  it.each([
    ["TIMEOUT_ERROR", "timeout"],
    ["MEMORY_LIMIT_ERROR", "memory"],
    ["DATA_ERROR", "error"],
  ])("records a %s failure as %s", async (code, result) => {
    doubles.execute.mockRejectedValue(
      toInstance({ message: "failed", code, logs: [] }, ExecutionError)
    );

    await expect(context.run()).rejects.toThrow("failed");

    expect(doubles.metrics.nodeRuns).toHaveBeenCalledWith(
      expect.objectContaining({ result })
    );
  });

  it("fails with a UserError, details kept, when the script threw a USER_ERROR", async () => {
    doubles.execute.mockRejectedValue(
      toInstance(
        {
          message: "Generated image is blocked: underage",
          code: "USER_ERROR",
          details: { categories: ["underage"] },
          logs: [],
        },
        ExecutionError
      )
    );

    const run = context.run();

    await expect(run).rejects.toBeInstanceOf(UserError);
    await expect(run).rejects.toMatchObject({
      message: "Generated image is blocked: underage",
      details: { categories: ["underage"] },
    });
  });

  it.each([
    {
      name: "records a failed run and fails with its error",
      run: () =>
        doubles.execute.mockRejectedValue(
          toInstance(
            {
              message: "too slow",
              code: "TIMEOUT_ERROR",
              logs: [{ ts: NOW, level: "info", message: "started" }],
            },
            ExecutionError
          )
        ),
      error: "too slow",
      results: ["timeout"],
    },
    {
      name: "fails a successful run before applying it",
      run: () =>
        doubles.execute.mockResolvedValue({
          result: { __type: "next", outputs: {} },
          logs: [{ ts: NOW, level: "info", message: "done" }],
        }),
      error: "logs unavailable",
      results: [],
    },
  ])(
    "when its logs cannot be stored, $name",
    async ({ run, error, results }) => {
      run();
      spyOnLiveState("appendLogs").mockRejectedValue(
        new Error("logs unavailable")
      );

      await expect(context.run()).rejects.toThrow(error);

      expect(
        doubles.metrics.nodeRuns.mock.calls.map(
          ([row]) => (row as { result: string }).result
        )
      ).toEqual(results);
    }
  );

  it("records unexpected script results as errors", async () => {
    doubles.execute.mockResolvedValue({ result: { __type: "?" }, logs: [] });

    await expect(context.run()).rejects.toThrow("Wrong handler results");

    expect(doubles.metrics.nodeRuns).toHaveBeenCalledWith(
      expect.objectContaining({ result: "error" })
    );
  });
});

describe("launch run metrics", () => {
  it("records a done launch with queue and run time", async () => {
    context.launch.startedAt = new Date(NOW - 2000);

    await context.run();

    expect(await liveState.markRunRecorded(context.launch._id, "error")).toBe(
      false
    );
    expect(doubles.metrics.launchRuns).toHaveBeenCalledExactlyOnceWith({
      launchedAt: context.launch.launchedAt,
      startedAt: new Date(NOW - 2000),
      finishedAt: EXECUTION_TIME,
      launch: context.launch._id,
      project: "project-test",
      pipeline: context.launch.pipeline.name,
      launchedBy: "user-test",
      scope: "scope_test",
      deploy: "",
      parent: "",
      parentNode: "",
      callers: [],
      status: "done",
      queuedMs: 3000,
      durationMs: 2000,
    });
  });

  it("records where a Child Launch was called from", async () => {
    Object.assign(context.launch, {
      deploy: { prefix: "team", slug: "summarize" },
      parent: "parent-launch",
      parentNode: "call_summarize",
      callers: ["project-root:call_child", "project-parent:call_summarize"],
    });

    await context.run();

    expect(doubles.metrics.launchRuns).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        deploy: "team/summarize",
        parent: "parent-launch",
        parentNode: "call_summarize",
        callers: ["project-root:call_child", "project-parent:call_summarize"],
      })
    );
  });

  it("records an interrupted launch at the interrupt time", async () => {
    const interruptedAt = new Date(NOW - 700);
    await liveState.interrupt(context.launch._id, "user", interruptedAt);

    const result = await context.run();

    expect(result).toBe(NodeJobResult.LAUNCH_INTERRUPTED);
    expect(doubles.execute).not.toHaveBeenCalled();
    expect(doubles.metrics.launchRuns).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        status: "interrupted",
        finishedAt: interruptedAt,
      })
    );
  });

  it.each(["interrupted", "error"] as const)(
    "records a launch that ended %s while queued as all queue time",
    async (status) => {
      context.launch.startedAt = undefined;

      await recordLaunchRun(context.launch, status, new Date(NOW + 1000));

      expect(doubles.metrics.launchRuns).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status,
          startedAt: new Date(NOW + 1000),
          finishedAt: new Date(NOW + 1000),
          queuedMs: 6000,
          durationMs: 0,
        })
      );
    }
  );

  it("records an error launch after the last attempt", async () => {
    context.job.attemptsMade = 3;

    await processNodeError(
      context.nodeJob,
      new Error("failed permanently"),
      context.job as unknown as Job
    );

    expect(doubles.metrics.launchRuns).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: "error", finishedAt: EXECUTION_TIME })
    );
  });

  it("records an error launch on a fatal failure", async () => {
    await processNodeError(
      context.nodeJob,
      new FatalError("cannot continue"),
      context.job as unknown as Job
    );

    expect(doubles.metrics.launchRuns).toHaveBeenCalledWith(
      expect.objectContaining({ status: "error" })
    );
  });

  it("keeps a retried launch open and counts the backoff as wait", async () => {
    await processNodeError(
      context.nodeJob,
      new Error("temporary failure"),
      context.job as unknown as Job
    );

    expect(doubles.metrics.launchRuns).not.toHaveBeenCalled();
    expect(await dueAt()).toBe(NOW);
  });

  it("sends only the first outcome of a launch", async () => {
    await liveState.markRunRecorded(context.launch._id, "done");

    await recordLaunchRun(context.launch, "error");

    expect(doubles.metrics.launchRuns).not.toHaveBeenCalled();
  });
});

describe("the Launch of a Test Case (ADR 0040)", () => {
  async function storeAs(calledVia: LaunchCalledVia) {
    liveStore.clear();
    context.launch.calledVia = calledVia;
    await context.store();
  }

  it.each(["done", "error", "interrupted"] as const)(
    "plans its test result and sends no launch run row when %s",
    async (status) => {
      context.launch.calledVia = "test";

      await recordLaunchRun(context.launch, status);

      expect(doubles.plans.testResult).toHaveBeenCalledExactlyOnceWith({
        launch: context.launch._id,
        status,
      });
      expect(doubles.metrics.launchRuns).not.toHaveBeenCalled();
      expect(doubles.updateOne).toHaveBeenCalledExactlyOnceWith(
        { _id: context.launch._id, status: { $exists: false } },
        { $set: { status } }
      );
      expect(doubles.plans.archive).toHaveBeenCalledOnce();
      expect(doubles.notify).toHaveBeenCalledOnce();
    }
  );

  it("plans the test result only for the first outcome", async () => {
    context.launch.calledVia = "test";

    await recordLaunchRun(context.launch, "done");
    await recordLaunchRun(context.launch, "error");

    expect(doubles.plans.testResult).toHaveBeenCalledOnce();
  });

  it("still ends when the test result can't be planned", async () => {
    context.launch.calledVia = "test";
    doubles.plans.testResult.mockRejectedValue(new Error("redis down"));

    await recordLaunchRun(context.launch, "done");

    expect(doubles.notify).toHaveBeenCalledOnce();
  });

  it.each([undefined, "api", "mcp", "child", "draft"] as const)(
    "plans no test result and keeps the rows of a launch called via %s",
    async (calledVia) => {
      await storeAs(calledVia);
      await liveState.addInvocation(context.launch._id, "echo_node", {
        startedAt: new Date(NOW - 1000),
        finishedAt: NOW - 500,
        waitMs: 0,
        durationMs: 500,
        attempt: 0,
      });

      await context.run();

      expect(doubles.plans.testResult).not.toHaveBeenCalled();
      expect(doubles.metrics.launchRuns).toHaveBeenCalledOnce();
      expect(doubles.metrics.nodeExecutions).toHaveBeenCalledOnce();
    }
  );

  it("sends its node runs but no node execution or launch run", async () => {
    await storeAs("test");

    await context.run();

    expect(doubles.metrics.nodeRuns).toHaveBeenCalledOnce();
    expect(doubles.metrics.nodeExecutions).not.toHaveBeenCalled();
    expect(doubles.metrics.launchRuns).not.toHaveBeenCalled();
    expect(doubles.plans.testResult).toHaveBeenCalledExactlyOnceWith({
      launch: context.launch._id,
      status: "done",
    });
    expect(
      await liveState.closeExecution(context.launch._id, "echo_node")
    ).toBeNull();
  });
});

describe("node execution records", () => {
  // an open execution with two invocations so far
  async function openExecution() {
    await liveState.addInvocation(context.launch._id, "echo_node", {
      startedAt: new Date(NOW - 60_000),
      finishedAt: NOW - 50_000,
      waitMs: 120,
      durationMs: 100,
      attempt: 0,
    });
    await liveState.addInvocation(context.launch._id, "echo_node", {
      startedAt: new Date(NOW - 1000),
      finishedAt: NOW - 500,
      waitMs: 900,
      durationMs: 200,
      attempt: 0,
    });
  }

  it("records the open execution when the node is done", async () => {
    await openExecution();

    await context.run();

    // the run that completes the node is its third invocation
    expect(doubles.metrics.nodeExecutions).toHaveBeenCalledExactlyOnceWith({
      startedAt: new Date(NOW - 60_000),
      finishedAt: EXECUTION_TIME,
      launch: context.launch._id,
      project: "project-test",
      pipeline: context.launch.pipeline.name,
      node: "echo_node",
      launchedBy: "user-test",
      deploy: "",
      parent: "",
      parentNode: "",
      callers: [],
      execution: "rapid",
      result: "done",
      waitMs: 120,
      durationMs: 60_000,
      activeMs: 300,
      invocations: 3,
      attempts: 1,
    });
    expect(
      await liveState.closeExecution(context.launch._id, "echo_node")
    ).toBeNull();
  });

  it("keeps the execution open on a repeat", async () => {
    await openExecution();
    executeFor(100, { __type: "repeat", delay: 2000 });

    await expect(context.run()).rejects.toThrow();

    expect(doubles.metrics.nodeExecutions).not.toHaveBeenCalled();
  });

  it("keeps the execution open on an error with attempts left", async () => {
    await openExecution();

    await processNodeError(
      context.nodeJob,
      new Error("temporary failure"),
      context.job as unknown as Job
    );

    expect(doubles.metrics.nodeExecutions).not.toHaveBeenCalled();
  });

  it.each([
    ["the last attempt", new Error("failed permanently"), 3, "error"],
    ["a fatal failure", new FatalError("cannot continue"), 0, "error"],
  ])("records the execution on %s", async (_, error, attemptsMade, result) => {
    await openExecution();
    context.job.attemptsMade = attemptsMade;

    await processNodeError(
      context.nodeJob,
      error,
      context.job as unknown as Job
    );

    expect(doubles.metrics.nodeExecutions).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ result, finishedAt: new Date(NOW - 500) })
    );
  });

  it("records the execution as interrupted at the interrupt time", async () => {
    await openExecution();
    const interruptedAt = new Date(NOW - 700);
    await liveState.interrupt(context.launch._id, "user", interruptedAt);

    await context.run();

    expect(doubles.metrics.nodeExecutions).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        result: "interrupted",
        finishedAt: interruptedAt,
        durationMs: 59_300,
      })
    );
  });

  it("sends nothing without an open execution", async () => {
    await recordNodeExecution(context.launch, "echo_node", "error");

    expect(doubles.metrics.nodeExecutions).not.toHaveBeenCalled();
  });
});

describe("worker metrics of runs", () => {
  it("observes a node run's wait and duration in seconds", async () => {
    const observe = vi.spyOn(workerMetrics, "observeNodeRun");
    withJobTiming(NOW - 1500, 500);
    executeFor(250, { __type: "next", outputs: {} });

    await context.run();

    expect(observe).toHaveBeenCalledExactlyOnceWith("rapid", 1, 0.25);
  });

  it("counts a node's execution by its package and catalog id", async () => {
    const observe = vi.spyOn(workerMetrics, "observeNodeExecution");
    const node = context.launch.pipeline.nodes.get("echo_node");
    Object.assign(node, {
      _id: "echo",
      package: "utils",
      script: "registry:utils@1/echo.js",
    });
    await liveState.addInvocation(context.launch._id, "echo_node", {
      startedAt: new Date(NOW - 1000),
      finishedAt: NOW - 500,
      waitMs: 0,
      durationMs: 500,
      attempt: 0,
    });

    await recordNodeExecution(context.launch, "echo_node", "timeout");

    expect(observe).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        execution: "rapid",
        _id: "echo",
        package: "utils",
      }),
      "timeout"
    );
  });

  it.each([
    { status: "done" as const },
    { status: "error" as const },
    { status: "interrupted" as const },
  ])(
    "tells the launching user's room that the launch ended $status",
    async ({ status }) => {
      context.launch.options.notify = false;

      await recordLaunchRun(context.launch, status);

      expect(doubles.notify).toHaveBeenCalledExactlyOnceWith(
        "user:user-test",
        "launch_ended",
        new LaunchEndedEvent({ launch: context.launch._id, status })
      );
    }
  );

  it("tells that a launch ended only once, with its first status", async () => {
    await recordLaunchRun(context.launch, "done");
    await recordLaunchRun(context.launch, "error");

    expect(doubles.notify).toHaveBeenCalledExactlyOnceWith(
      "user:user-test",
      "launch_ended",
      new LaunchEndedEvent({ launch: context.launch._id, status: "done" })
    );
  });

  it.each([
    { status: "done" as const },
    { status: "error" as const },
    { status: "interrupted" as const },
  ])("keeps the $status on the stored launch", async ({ status }) => {
    await recordLaunchRun(context.launch, status);

    expect(doubles.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: context.launch._id, status: { $exists: false } },
      { $set: { status } }
    );
  });

  it("keeps why an interrupted launch was interrupted, on the stored launch and its run", async () => {
    await liveState.interrupt(context.launch._id, "caller_ended");

    await recordLaunchRun(context.launch, "interrupted");

    expect(doubles.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: context.launch._id, status: { $exists: false } },
      { $set: { status: "interrupted", interruptCause: "caller_ended" } }
    );
    expect(doubles.metrics.launchRuns).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        status: "interrupted",
        interruptCause: "caller_ended",
      })
    );
    expect(doubles.notify).toHaveBeenCalledExactlyOnceWith(
      "user:user-test",
      "launch_ended",
      new LaunchEndedEvent({
        launch: context.launch._id,
        status: "interrupted",
        interruptCause: "caller_ended",
      })
    );
  });

  it("records the first cause of a launch interrupted twice", async () => {
    await liveState.interrupt(context.launch._id, "caller_ended");
    await liveState.interrupt(context.launch._id, "user");

    await recordLaunchRun(context.launch, "interrupted");

    expect(doubles.metrics.launchRuns).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ interruptCause: "caller_ended" })
    );
  });

  it.each([
    // a failed Launch is stopped once its error run is recorded
    { name: "a failed launch that was stopped", status: "error" as const },
    // the awaited outputs are set: the rest of a finished Launch stops
    { name: "a finished launch that was stopped", status: "done" as const },
  ])("keeps no interrupt cause on the run of $name", async ({ status }) => {
    await liveState.interrupt(context.launch._id, "failed");

    await recordLaunchRun(context.launch, status);

    expect(doubles.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: context.launch._id, status: { $exists: false } },
      { $set: { status } }
    );
    expect(doubles.metrics.launchRuns.mock.calls[0][0]).not.toHaveProperty(
      "interruptCause"
    );
  });

  it("records an interrupted launch that has no cause without one", async () => {
    await recordLaunchRun(context.launch, "interrupted");

    expect(doubles.metrics.launchRuns.mock.calls[0][0]).not.toHaveProperty(
      "interruptCause"
    );
  });

  it("keeps only the first status on the stored launch", async () => {
    await recordLaunchRun(context.launch, "done");
    await recordLaunchRun(context.launch, "error");

    expect(doubles.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: context.launch._id, status: { $exists: false } },
      { $set: { status: "done" } }
    );
  });

  it("still records the run when the status can't be stored", async () => {
    doubles.updateOne.mockRejectedValue(new Error("mongo down"));

    await recordLaunchRun(context.launch, "done");

    expect(doubles.metrics.launchRuns).toHaveBeenCalledOnce();
    expect(doubles.notify).toHaveBeenCalledOnce();
  });

  it("plans archiving the launch once, after its first status", async () => {
    await recordLaunchRun(context.launch, "done");
    await recordLaunchRun(context.launch, "error");

    expect(doubles.plans.archive).toHaveBeenCalledExactlyOnceWith(
      { launch: context.launch._id },
      { delay: ARCHIVE_DELAY }
    );
  });

  it("still records the run when archiving can't be planned", async () => {
    doubles.plans.archive.mockRejectedValue(new Error("redis down"));

    await recordLaunchRun(context.launch, "done");

    expect(doubles.metrics.launchRuns).toHaveBeenCalledOnce();
  });

  it("counts a finished launch once by its first status", async () => {
    const observe = vi.spyOn(workerMetrics, "observeLaunchFinished");

    await recordLaunchRun(context.launch, "done");
    await recordLaunchRun(context.launch, "error");

    expect(observe).toHaveBeenCalledExactlyOnceWith("done");
  });
});
