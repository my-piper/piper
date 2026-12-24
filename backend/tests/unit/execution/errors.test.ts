import {
  doubles,
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { spyOnLiveState } from "../../helpers/live-state";
import { nodeExecutionFixture } from "../../helpers/node-execution";
import { EXECUTION_TIME } from "../../fixtures/launch";
import type { Job } from "app/queue";
import { BASE_URL } from "consts/core";
import {
  FatalError,
  MemoryLimitError,
  SandboxUnavailableError,
  TimeoutError,
  UserError,
} from "types/errors";
import { processNodeError } from "jobs/process-node/process-node-error";
import { LaunchDeploy } from "models/launch";
import { beforeEach, describe, expect, it, vi } from "vitest";

let context: ReturnType<typeof nodeExecutionFixture>;

beforeEach(async () => {
  resetExecutionDoubles();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  context = nodeExecutionFixture();
  await context.store();
});

describe("worker execution error reporting", () => {
  it("records retryable failures without terminating the launch early", async () => {
    const error = new Error("temporary failure");

    await processNodeError(
      context.nodeJob,
      error,
      context.job as unknown as Job
    );

    expect(await liveState.status(context.launch._id, "echo_node")).toEqual({
      state: "error",
      error: "temporary failure",
    });
    expect(await liveState.errors(context.launch._id)).toEqual([]);
    expect(
      await liveState.dueAt(context.launch._id, "echo_node", "job-test")
    ).toBe(EXECUTION_TIME.getTime());
    expect(doubles.metrics.errors).toHaveBeenCalledWith(
      expect.objectContaining({
        launch: context.launch._id,
        message: error.message,
        kind: "app",
        attempt: 0,
        maxAttempts: 3,
        occurredAt: EXECUTION_TIME,
      })
    );
    expect(doubles.notify).toHaveBeenCalledWith(
      `launch:${context.launch._id}`,
      "node_error",
      expect.objectContaining({ node: "echo_node" })
    );
    expect(doubles.captureException).toHaveBeenCalledWith(
      error,
      expect.any(Object)
    );
    expect(doubles.plans.errors).not.toHaveBeenCalled();
    expect(context.job.remove).not.toHaveBeenCalled();
  });

  it("stores a launch error after the last attempt", async () => {
    context.job.attemptsMade = 3;

    await processNodeError(
      context.nodeJob,
      new Error("failed permanently"),
      context.job as unknown as Job
    );

    expect(await liveState.errors(context.launch._id)).toEqual([
      "failed permanently",
    ]);
    expect(doubles.plans.errors).toHaveBeenCalledExactlyOnceWith({
      launch: context.launch._id,
    });
  });

  it.each([FatalError, TimeoutError, MemoryLimitError])(
    "terminates %s failures immediately",
    async (ErrorType) => {
      const failure = new ErrorType("cannot continue");
      await processNodeError(
        context.nodeJob,
        new Error("earlier failure"),
        Object.assign({}, context.job, { attemptsMade: 3 }) as unknown as Job
      );

      await processNodeError(
        context.nodeJob,
        failure,
        context.job as unknown as Job
      );

      expect(await liveState.errors(context.launch._id)).toEqual([
        "cannot continue",
        "earlier failure",
      ]);
      expect(doubles.plans.errors).toHaveBeenLastCalledWith({
        launch: context.launch._id,
      });
      expect(context.job.remove).toHaveBeenCalledOnce();
      expect(doubles.captureException).toHaveBeenLastCalledWith(
        failure,
        expect.any(Object)
      );
    }
  );

  it.each([FatalError, TimeoutError, MemoryLimitError])(
    "records a %s failure on the last attempt once",
    async (ErrorType) => {
      context.job.attemptsMade = 3;
      const failure = new ErrorType("cannot continue");

      await processNodeError(
        context.nodeJob,
        failure,
        context.job as unknown as Job
      );

      expect(await liveState.errors(context.launch._id)).toEqual([
        "cannot continue",
      ]);
      expect(doubles.plans.errors).toHaveBeenCalledExactlyOnceWith({
        launch: context.launch._id,
      });
      expect(context.job.remove).toHaveBeenCalledOnce();
    }
  );

  it("fails a user error at once without reporting it to Sentry", async () => {
    const failure = new UserError("Generated image is blocked: underage");

    await processNodeError(
      context.nodeJob,
      failure,
      context.job as unknown as Job
    );

    expect(await liveState.errors(context.launch._id)).toEqual([
      "Generated image is blocked: underage",
    ]);
    expect(await liveState.failedByUser(context.launch._id)).toBe(true);
    expect(doubles.metrics.errors).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Generated image is blocked: underage",
        kind: "user",
      })
    );
    expect(doubles.plans.errors).toHaveBeenCalledOnce();
    expect(context.job.remove).toHaveBeenCalledOnce();
    expect(doubles.captureException).not.toHaveBeenCalled();
  });

  it("doesn't count a launch with an app error as failed by the user", async () => {
    context.job.attemptsMade = 3;
    await processNodeError(
      context.nodeJob,
      new Error("service unavailable"),
      context.job as unknown as Job
    );

    await processNodeError(
      context.nodeJob,
      new UserError("blocked"),
      context.job as unknown as Job
    );

    expect(await liveState.errors(context.launch._id)).toEqual([
      "blocked",
      "service unavailable",
    ]);
    expect(await liveState.failedByUser(context.launch._id)).toBe(false);
  });

  it("does not mask a fatal failure when removing a locked job fails", async () => {
    context.job.remove.mockRejectedValue(new Error("job is locked"));

    await processNodeError(
      context.nodeJob,
      new FatalError("cannot continue"),
      context.job as unknown as Job
    );

    expect(doubles.plans.errors).toHaveBeenCalledOnce();
    expect(context.job.remove).toHaveBeenCalledOnce();
  });

  it("only reports the failure when the launch has expired", async () => {
    vi.advanceTimersByTime(8 * 24 * 3600 * 1000);
    const error = new Error("expired");

    await processNodeError(
      context.nodeJob,
      error,
      context.job as unknown as Job
    );

    expect(await liveState.status(context.launch._id, "echo_node")).toBeNull();
    expect(doubles.metrics.errors).not.toHaveBeenCalled();
    expect(doubles.notify).not.toHaveBeenCalled();
    expect(doubles.captureException).toHaveBeenCalledWith(
      error,
      expect.any(Object)
    );
  });

  it("reports the failure even when recording it fails", async () => {
    const error = new Error("service unavailable");
    spyOnLiveState("nodeFailed").mockRejectedValueOnce(
      new Error("redis is down")
    );

    const handled = processNodeError(
      context.nodeJob,
      error,
      context.job as unknown as Job
    );

    await expect(handled).rejects.toThrow("redis is down");
    expect(doubles.captureException).toHaveBeenCalledWith(
      error,
      expect.any(Object)
    );
  });
});

describe("Sentry tags of a node failure", () => {
  beforeEach(async () => {
    const node = context.launch.pipeline.nodes.get("echo_node");
    node.package = "utils";
    node.version = 3;
    context.launch.deploy = new LaunchDeploy({
      prefix: null,
      slug: "echo-api",
    });
    context.launch.parent = "launch-parent";
    await context.store();
  });

  it("tags the failure with its pipeline, node and error code", async () => {
    const error = new Error("script crashed");

    await processNodeError(
      context.nodeJob,
      error,
      context.job as unknown as Job
    );

    expect(doubles.captureException).toHaveBeenCalledExactlyOnceWith(error, {
      tags: {
        queue: "process_regular_node",
        pipeline: "project-test",
        pipeline_title: "Test project",
        node: "echo_node",
        node_type: "utils/echo_node",
        deploy: "echo-api",
        error_code: "Error",
      },
      extra: {
        launch: context.launch._id,
        node: "echo_node",
        url: `${BASE_URL}/launches/${context.launch._id}/(right:nodes/echo_node)`,
        node_version: 3,
        parent_launch: "launch-parent",
        job_id: "job-test",
        attempt: 0,
        max_attempts: 3,
      },
    });
  });

  it.each([
    [TimeoutError, "TIMEOUT_ERROR"],
    [MemoryLimitError, "MEMORY_LIMIT_ERROR"],
  ])("groups a %s per pipeline and node", async (ErrorType, code) => {
    const failure = new ErrorType("cannot continue");

    await processNodeError(
      context.nodeJob,
      failure,
      context.job as unknown as Job
    );

    expect(doubles.captureException).toHaveBeenCalledExactlyOnceWith(
      failure,
      expect.objectContaining({
        tags: expect.objectContaining({ error_code: code }),
        fingerprint: [code, "project-test", "echo_node"],
      })
    );
  });

  it.each([
    [new FatalError("fatal"), "FATAL_ERROR"],
    [new SandboxUnavailableError(), "SandboxUnavailableError"],
    [
      Object.assign(new Error("bad request"), { code: "BAD_SCRIPT" }),
      "BAD_SCRIPT",
    ],
  ])("names the error code of %s", async (failure, code) => {
    await processNodeError(
      context.nodeJob,
      failure,
      context.job as unknown as Job
    );

    const [, scope] = doubles.captureException.mock.calls[0];
    expect(scope.tags.error_code).toBe(code);
    expect(scope).not.toHaveProperty("fingerprint");
  });

  it("tags only the job's node when the launch has expired", async () => {
    vi.advanceTimersByTime(8 * 24 * 3600 * 1000);
    const error = new TimeoutError("expired");

    await processNodeError(
      context.nodeJob,
      error,
      context.job as unknown as Job
    );

    expect(doubles.captureException).toHaveBeenCalledExactlyOnceWith(error, {
      tags: {
        queue: "process_regular_node",
        node: "echo_node",
        error_code: "TIMEOUT_ERROR",
      },
      extra: expect.objectContaining({ launch: context.launch._id }),
      fingerprint: ["TIMEOUT_ERROR", "", "echo_node"],
    });
  });

  it("reports the failure before a failed read of the launch throws", async () => {
    const error = new Error("script crashed");
    spyOnLiveState("get").mockRejectedValueOnce(new Error("redis down"));

    const handled = processNodeError(
      context.nodeJob,
      error,
      context.job as unknown as Job
    );

    await expect(handled).rejects.toThrow("redis down");
    expect(doubles.captureException).toHaveBeenCalledExactlyOnceWith(error, {
      tags: {
        queue: "process_regular_node",
        node: "echo_node",
        error_code: "Error",
      },
      extra: expect.objectContaining({ launch: context.launch._id }),
    });
  });
});
