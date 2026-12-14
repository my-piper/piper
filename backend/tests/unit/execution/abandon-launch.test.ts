import {
  doubles,
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { launchFixture } from "../../fixtures/launch";
import {
  ABANDONED_ERROR,
  abandonLaunch,
} from "packages/launches/abandon-launch";
import { beforeEach, describe, expect, it } from "vitest";

let launch: ReturnType<typeof launchFixture>;

beforeEach(async () => {
  resetExecutionDoubles();
  launch = launchFixture();
  await liveState.create(launch, []);
});

describe("ending an abandoned Launch", () => {
  it("records its error, then its run as error, which plans its archive", async () => {
    const ended = await abandonLaunch(launch._id);

    expect(ended).toBe(true);
    expect(await liveState.errorsWithFailures(launch._id)).toEqual({
      errors: [ABANDONED_ERROR],
      failures: [expect.objectContaining({ message: ABANDONED_ERROR })],
    });
    expect(doubles.metrics.launchRuns).toHaveBeenCalledWith(
      expect.objectContaining({ launch: launch._id, status: "error" })
    );
    expect(doubles.plans.archive).toHaveBeenCalledOnce();
  });

  it("leaves a Launch whose run was recorded meanwhile", async () => {
    await liveState.markRunRecorded(launch._id, "done");

    const ended = await abandonLaunch(launch._id);

    expect(ended).toBe(false);
    expect(await liveState.errors(launch._id)).toEqual([]);
    expect(doubles.metrics.launchRuns).not.toHaveBeenCalled();
  });

  it("leaves a Launch whose live state is gone", async () => {
    const ended = await abandonLaunch("launch-gone");

    expect(ended).toBe(false);
  });
});
