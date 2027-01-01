import {
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import {
  readChildren,
  runningChildren,
} from "packages/launches/child-launches";
import { endedAs, liveEnd } from "packages/launches/launch-outcome";
import { resolveLaunchStatuses } from "packages/launches/launch-status";
import { waitForLaunch } from "packages/launches/wait-for-launch";
import { storedReport } from "packages/mcp/launch-report";
import { beforeEach, describe, expect, it, vi } from "vitest";

let launch: ReturnType<typeof launchFixture>;

const fail = () =>
  liveState.nodeFailed(
    launch._id,
    "sink_node",
    "Upstream is down",
    { outcome: "exhausted" },
    null
  );

const fill = () =>
  liveState.nodeCompleted(
    launch,
    "echo_node",
    { processed: true, pipelineOutputs: { result: '{"answer":42}' } },
    null
  );

beforeEach(async () => {
  resetExecutionDoubles();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  launch = launchFixture();
  await liveState.create(launch, []);
});

describe("how a Launch ended", () => {
  it.each([
    { signs: {}, status: null },
    { signs: { interrupted: true }, status: "interrupted" },
    { signs: { interrupted: true, outputsSet: true }, status: "done" },
    { signs: { outputsSet: true, failed: true }, status: "error" },
    { signs: { stored: "done", failed: true }, status: "done" },
    {
      signs: { stored: "interrupted", failed: true, outputsSet: true },
      status: "interrupted",
    },
    { signs: { recorded: "done", stored: "error" }, status: "done" },
  ] as const)("is $status with $signs", ({ signs, status }) => {
    expect(endedAs(signs)).toBe(status);
  });

  it("is read with its public errors and its cause", async () => {
    await liveState.nodeFailed(
      launch._id,
      "echo_node",
      "Child launch nested (0b854b) failed: Execution timeout",
      { outcome: "fatal", child: "0b854b", cause: "Execution timeout" },
      null
    );
    await liveState.markRunRecorded(launch._id, "error");
    await liveState.interrupt(launch._id, "failed");

    const end = await liveEnd(launch);

    expect(end).toMatchObject({
      status: "error",
      interruptCause: "failed",
      errors: ["Child launch nested (0b854b) failed: Execution timeout"],
      publicErrors: ["Execution timeout"],
    });
  });

  it("is a failure for a Launch recorded as failed that kept no error", async () => {
    await liveState.markRunRecorded(launch._id, "error");

    const end = await liveEnd(launch);

    expect(end).toMatchObject({ status: "error", publicErrors: [] });
  });

  it("is unknown once the live state expired", async () => {
    const gone = Object.assign(launchFixture(), { _id: "launch-gone" });

    expect(await liveEnd(gone)).toBeNull();
  });
});

describe("an interrupted Child Launch", () => {
  beforeEach(async () => {
    await liveState.setChildren("parent", "caller", { child: launch._id });
    await liveState.interrupt(launch._id, "user");
    await liveState.markRunRecorded(launch._id, "interrupted");
  });

  it("reads as running to the script, though it runs no more", async () => {
    const children = await readChildren("parent", "caller");

    expect(children.child.status).toBe("running");
    expect(await runningChildren("parent", "caller")).toEqual([]);
  });

  it("reads as finished to the script when its outputs came all the same", async () => {
    await fill();

    const children = await readChildren("parent", "caller");

    expect(children.child.status).toBe("finished");
  });
});

describe("an interrupted Child Launch whose Node then fails", () => {
  it("fails the Node that started it, which would wait for it in vain", async () => {
    await liveState.setChildren("parent", "caller", { child: launch._id });
    await liveState.interrupt(launch._id, "user");
    await liveState.markRunRecorded(launch._id, "interrupted");
    await fail();

    const reading = readChildren("parent", "caller");

    await expect(reading).rejects.toThrow("Upstream is down");
  });
});

describe("a Launch recorded done in which a Node fails later", () => {
  beforeEach(async () => {
    await fill();
    await liveState.markRunRecorded(launch._id, "done");
    await fail();
  });

  it("is done in the lists", async () => {
    const statuses = await resolveLaunchStatuses([launch]);

    expect(statuses.get(launch._id).status).toBe("done");
  });

  it("is finished for a caller that waits for it", async () => {
    const waited = await waitForLaunch(launch._id, { timeout: 0 });

    expect(waited).toMatchObject({
      status: "finished",
      outputs: new Map([["result", { answer: 42 }]]),
    });
  });

  it("is finished for the Node that started it", async () => {
    await liveState.setChildren("parent", "caller", { child: launch._id });

    const children = await readChildren("parent", "caller");

    expect(children).toEqual({
      child: {
        launch: launch._id,
        status: "finished",
        outputs: { result: { answer: 42 } },
      },
    });
    expect(await liveState.interruptedAt(launch._id)).toBeNull();
  });

  it("is finished for an agent once its live state expired", () => {
    launch.errors = ["Upstream is down"];

    const report = storedReport(launch, { status: "done" });

    expect(report).toMatchObject({ status: "finished" });
  });
});
