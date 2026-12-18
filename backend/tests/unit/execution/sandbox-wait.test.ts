import {
  doubles,
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { nodeExecutionFixture } from "../../helpers/node-execution";
import { EXECUTION_TIME } from "../../fixtures/launch";
import { DelayedError } from "bullmq";
import { minutesToMilliseconds } from "date-fns";
import { processNode } from "jobs/process-node/process-node-handler";
import type { Job } from "app/queue";
import { SANDBOX_WAIT_WINDOW, sandboxWait } from "packages/nodes/sandbox-wait";
import { SandboxUnavailableError } from "types/errors";
import { NodeJobResult } from "types/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

let context: ReturnType<typeof nodeExecutionFixture>;

const unavailable = () =>
  new SandboxUnavailableError("Sandbox unavailable: ECONNRESET");

beforeEach(async () => {
  resetExecutionDoubles();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  context = nodeExecutionFixture();
  await context.store();
});

describe("a node the sandbox could not run", () => {
  it("waits and runs again without using an attempt", async () => {
    doubles.execute.mockRejectedValueOnce(unavailable());

    await expect(context.handle()).rejects.toBeInstanceOf(DelayedError);

    const now = EXECUTION_TIME.getTime();
    expect(context.job.moveToDelayed).toHaveBeenCalledExactlyOnceWith(
      now + 2_000
    );
    expect(context.job.updateData).toHaveBeenCalledExactlyOnceWith({
      launch: context.launch._id,
      node: "echo_node",
      sandboxUnavailableSince: now,
      sandboxWaits: 1,
    });
    expect(context.job.attemptsMade).toBe(0);
    expect(doubles.notify).toHaveBeenCalledWith(
      `launch:${context.launch._id}`,
      "node_sandbox_unavailable",
      expect.objectContaining({ node: "echo_node" })
    );
    expect(doubles.notify).not.toHaveBeenCalledWith(
      expect.anything(),
      "node_error",
      expect.anything()
    );
    const { lines } = await liveState.logs(context.launch._id, "echo_node");
    expect(lines).toEqual([
      expect.objectContaining({
        level: "warn",
        message: "Sandbox unavailable: ECONNRESET, retrying in 2s",
      }),
    ]);
  });

  it("releases the node, so the job runs it once the sandbox is back", async () => {
    doubles.execute.mockRejectedValueOnce(unavailable());
    await expect(context.handle()).rejects.toBeInstanceOf(DelayedError);

    const result = await context.handle();

    expect(result).toBe(NodeJobResult.NODE_PROCESSED);
    expect(doubles.execute).toHaveBeenCalledTimes(2);
  });

  it("waits from the start again once a run reached the sandbox", async () => {
    context.nodeJob.sandboxUnavailableSince =
      EXECUTION_TIME.getTime() - SANDBOX_WAIT_WINDOW;
    context.nodeJob.sandboxWaits = 25;

    await context.handle();

    expect(context.job.updateData).toHaveBeenCalledExactlyOnceWith({
      launch: context.launch._id,
      node: "echo_node",
    });
    expect(context.nodeJob.sandboxUnavailableSince).toBeUndefined();
    expect(context.nodeJob.sandboxWaits).toBeUndefined();
  });

  it("keeps the wait when the run fails before it reaches the sandbox", async () => {
    context.nodeJob.sandboxUnavailableSince = EXECUTION_TIME.getTime();
    context.nodeJob.sandboxWaits = 2;
    doubles.execute.mockRejectedValueOnce(new Error("script failed"));

    await expect(context.handle()).rejects.toThrow("script failed");

    expect(context.job.updateData).not.toHaveBeenCalled();
    expect(context.nodeJob.sandboxWaits).toBe(2);
  });

  it("tells nobody of the wait once the launch was interrupted", async () => {
    doubles.execute.mockImplementationOnce(async () => {
      await liveState.interrupt(context.launch._id, "user");
      throw unavailable();
    });

    await expect(context.handle()).rejects.toBeInstanceOf(DelayedError);

    expect(context.job.moveToDelayed).toHaveBeenCalledOnce();
    expect(doubles.notify).not.toHaveBeenCalledWith(
      expect.anything(),
      "node_sandbox_unavailable",
      expect.anything()
    );
  });

  it("leaves the job data alone when it never waited", async () => {
    await context.handle();

    expect(context.job.updateData).not.toHaveBeenCalled();
  });

  it("waits longer each time, up to 30 seconds", async () => {
    context.nodeJob.sandboxUnavailableSince = EXECUTION_TIME.getTime();
    context.nodeJob.sandboxWaits = 3;
    doubles.execute.mockRejectedValueOnce(unavailable());

    await expect(context.handle()).rejects.toBeInstanceOf(DelayedError);

    expect(context.job.moveToDelayed).toHaveBeenCalledExactlyOnceWith(
      EXECUTION_TIME.getTime() + 16_000
    );
    expect(context.job.updateData).toHaveBeenCalledWith(
      expect.objectContaining({ sandboxWaits: 4 })
    );
    expect([0, 1, 2, 3, 4, 5, 10].map(sandboxWait)).toEqual([
      2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000,
    ]);
  });

  it("fails the node with the error once it waited for 10 minutes", async () => {
    context.nodeJob.sandboxUnavailableSince =
      EXECUTION_TIME.getTime() - SANDBOX_WAIT_WINDOW;
    context.nodeJob.sandboxWaits = 25;
    const error = unavailable();
    doubles.execute.mockRejectedValueOnce(error);

    await expect(
      processNode(context.nodeJob, context.job as unknown as Job)
    ).rejects.toBe(error);

    expect(SANDBOX_WAIT_WINDOW).toBe(minutesToMilliseconds(10));
    expect(context.job.moveToDelayed).not.toHaveBeenCalled();
    expect(context.job.updateData).not.toHaveBeenCalled();
  });
});
