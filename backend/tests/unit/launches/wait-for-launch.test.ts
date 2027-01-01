import {
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { liveStore, spyOnLiveState } from "../../helpers/live-state";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { NotFoundError } from "types/errors";
import {
  LaunchProgress,
  waitForLaunch,
} from "packages/launches/wait-for-launch";
import { beforeEach, describe, expect, it, vi } from "vitest";

const INTERVAL = 1_000;
const TIMEOUT = 5_000;

let launch: ReturnType<typeof launchFixture>;

function progress(echo: object = {}): LaunchProgress {
  return {
    done: "state" in echo && echo.state === "done" ? 1 : 0,
    total: 2,
    nodes: [{ node: "echo_node", ...echo }, { node: "sink_node" }],
  };
}

async function finish() {
  await liveState.nodeCompleted(
    launch,
    "echo_node",
    {
      processed: true,
      pipelineOutputs: { result: '{"answer":42}' },
    },
    null
  );
}

beforeEach(async () => {
  resetExecutionDoubles();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  launch = launchFixture();
  await liveState.create(launch, []);
});

describe("waiting for a launch", () => {
  it("does not take a launch for running when its live state expires while it is looked at", async () => {
    const signs = await liveState.endSigns(launch);
    spyOnLiveState("endSigns").mockImplementationOnce(async () => {
      liveStore.clear();
      return signs;
    });

    const waiting = waitForLaunch(launch._id, { timeout: 0 });

    await expect(waiting).rejects.toThrow(NotFoundError);
  });

  it("resolves with the outputs of a finished launch", async () => {
    await finish();

    const result = await waitForLaunch(launch._id, { timeout: TIMEOUT });

    expect(result).toEqual({
      launchId: launch._id,
      status: "finished",
      outputs: new Map([["result", { answer: 42 }]]),
      progress: progress({ state: "done" }),
    });
  });

  it("resolves with the error of a failed launch", async () => {
    await liveState.nodeFailed(
      launch._id,
      "echo_node",
      "Upstream is down",
      { outcome: "exhausted" },
      null
    );

    const result = await waitForLaunch(launch._id, { timeout: TIMEOUT });

    expect(result).toMatchObject({
      status: "failed",
      error: "Upstream is down",
      errors: ["Upstream is down"],
      progress: progress({ state: "error" }),
    });
  });

  it("resolves with the error of a failed launch that was stopped", async () => {
    await liveState.nodeFailed(
      launch._id,
      "echo_node",
      "Upstream is down",
      { outcome: "exhausted" },
      null
    );
    await liveState.interrupt(launch._id, "user");

    const result = await waitForLaunch(launch._id, { timeout: TIMEOUT });

    expect(result).toMatchObject({
      status: "failed",
      error: "Upstream is down",
    });
  });

  it("resolves with the time and the cause of an interrupt", async () => {
    await liveState.interrupt(launch._id, "user");

    const result = await waitForLaunch(launch._id, { timeout: TIMEOUT });

    expect(result).toMatchObject({
      status: "interrupted",
      interruptedAt: EXECUTION_TIME,
      interruptCause: "user",
    });
  });

  it("resolves when the launch finishes during the wait", async () => {
    const waiting = waitForLaunch(launch._id, { timeout: TIMEOUT });
    await vi.advanceTimersByTimeAsync(INTERVAL);

    await finish();
    await vi.advanceTimersByTimeAsync(INTERVAL);

    await expect(waiting).resolves.toMatchObject({ status: "finished" });
  });

  it("resolves as running once the timeout passes", async () => {
    const waiting = waitForLaunch(launch._id, {
      timeout: TIMEOUT,
      interval: INTERVAL,
    });

    await vi.advanceTimersByTimeAsync(TIMEOUT);

    await expect(waiting).resolves.toEqual({
      launchId: launch._id,
      status: "running",
      outputs: new Map(),
      progress: progress(),
    });
  });

  it("looks once with a zero timeout", async () => {
    const result = await waitForLaunch(launch._id, { timeout: 0 });

    expect(result).toMatchObject({ status: "running" });
  });

  it("rejects with the abort reason and leaves the launch running", async () => {
    const controller = new AbortController();
    const waiting = waitForLaunch(launch._id, {
      timeout: TIMEOUT,
      signal: controller.signal,
    });
    const rejected = expect(waiting).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.advanceTimersByTimeAsync(INTERVAL);

    controller.abort();

    await rejected;
    expect(vi.getTimerCount()).toBe(0);
    expect(await liveState.interruptedAt(launch._id)).toBeNull();
  });

  it("rejects at once with a signal already aborted", async () => {
    const signal = AbortSignal.abort();

    const waiting = waitForLaunch(launch._id, { timeout: TIMEOUT, signal });

    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects for a launch without live state", async () => {
    const waiting = waitForLaunch("launch-gone", { timeout: TIMEOUT });

    await expect(waiting).rejects.toBeInstanceOf(NotFoundError);
  });

  it("reports node progress only when it changes", async () => {
    const onProgress = vi.fn();
    const waiting = waitForLaunch(launch._id, {
      timeout: TIMEOUT * 2,
      onProgress,
    });
    await vi.advanceTimersByTimeAsync(INTERVAL * 2);

    await liveState.nodeStarted(launch._id, "echo_node", "run-1");
    await vi.advanceTimersByTimeAsync(INTERVAL);
    await liveState.nodeRepeats(
      launch._id,
      "echo_node",
      "job-1",
      {
        dueAt: EXECUTION_TIME.getTime(),
        progress: { total: 10, processed: 2 },
      },
      "run-1"
    );
    // the repeating run ends, and the next one completes the node
    await liveState.nodeStopped(launch._id, "echo_node", "run-1");
    await vi.advanceTimersByTimeAsync(INTERVAL * 2);
    await finish();
    await vi.advanceTimersByTimeAsync(INTERVAL);

    await expect(waiting).resolves.toMatchObject({ status: "finished" });
    expect(onProgress.mock.calls).toEqual([
      [progress()],
      [progress({ state: "running" })],
      [progress({ state: "running", processed: 2, total: 10 })],
      [progress({ state: "done", processed: 2, total: 10 })],
    ]);
  });
});
