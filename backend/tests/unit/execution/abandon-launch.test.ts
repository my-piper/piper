import {
  doubles,
  liveState,
  liveStore,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import {
  ABANDONED_ERROR,
  abandonLaunch,
} from "packages/launches/abandon-launch";
import {
  NODE_JOB_DUE,
  NODE_PROCESSING_LOCK,
} from "packages/launches/live-state/keys";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const HOUR = 3_600_000;
// two hours after the fixture Launch started
const NOW = new Date(EXECUTION_TIME.getTime() + 2 * HOUR);

let launch: ReturnType<typeof launchFixture>;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  resetExecutionDoubles();
  launch = launchFixture();
  // unscoped: a scoped Launch joins its scope with a heartbeat
  launch.scope.activated = false;
  await liveState.create(launch, []);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ending an abandoned Launch", () => {
  it("records its error, then its run as error, which plans its archive", async () => {
    const ended = await abandonLaunch(launch._id, NOW);

    expect(ended).toBe(true);
    expect(await liveState.errorsWithFailures(launch._id)).toEqual({
      errors: [ABANDONED_ERROR],
      failures: [
        expect.objectContaining({
          node: "",
          message: ABANDONED_ERROR,
          kind: "app",
        }),
      ],
    });
    expect(doubles.metrics.launchRuns).toHaveBeenCalledWith(
      expect.objectContaining({ launch: launch._id, status: "error" })
    );
    expect(doubles.plans.archive).toHaveBeenCalledOnce();
  });

  it("leaves a Launch whose run was recorded meanwhile", async () => {
    await liveState.markRunRecorded(launch._id, "done");

    const ended = await abandonLaunch(launch._id, NOW);

    expect(ended).toBe(false);
    expect(await liveState.errors(launch._id)).toEqual([]);
    expect(doubles.metrics.launchRuns).not.toHaveBeenCalled();
  });

  it("leaves a Launch that has a heartbeat again", async () => {
    await liveState.beat(launch._id, NOW);

    const ended = await abandonLaunch(launch._id, NOW);

    expect(ended).toBe(false);
    expect(await liveState.errors(launch._id)).toEqual([]);
  });

  it("leaves a Launch with a retry due later, whatever its active-until says", async () => {
    await liveState.addJob(launch._id, "echo_node", "job-retry");
    await liveStore.exec([
      {
        op: "set",
        key: NODE_JOB_DUE(launch._id, "echo_node", "job-retry"),
        value: String(NOW.getTime() + 15 * 60_000),
      },
    ]);
    await liveState.planned(launch._id, NOW.getTime() - 2 * HOUR);

    const ended = await abandonLaunch(launch._id, NOW);

    expect(ended).toBe(false);
  });

  it("leaves a Launch whose Node takes its processing lock before the claim", async () => {
    await liveStore.exec([
      {
        op: "set",
        key: NODE_PROCESSING_LOCK(launch._id, "echo_node"),
        value: "run-token",
      },
    ]);

    const ended = await liveState.abandoned(
      launch._id,
      [...launch.pipeline.nodes.keys()],
      ABANDONED_ERROR
    );

    expect(ended).toBe(false);
    expect(await liveState.errors(launch._id)).toEqual([]);
  });

  it("leaves a Launch whose live state is gone", async () => {
    const ended = await abandonLaunch("launch-gone", NOW);

    expect(ended).toBe(false);
  });
});
