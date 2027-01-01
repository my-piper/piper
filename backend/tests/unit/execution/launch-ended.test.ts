import {
  doubles,
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { history } from "../../helpers/launch-history";
import { spyOnLiveState } from "../../helpers/live-state";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { abandonLaunch } from "packages/launches/abandon-launch";
import { launchEnded } from "packages/launches/launch-ended";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SCOPE = "scope_test";
const HOUR = 3_600_000;

let launch: ReturnType<typeof launchFixture>;

/** A Launch in a Scope of one place. */
async function scoped(_id: string, started: boolean) {
  const joined = Object.assign(launchFixture(), { _id });
  Object.assign(joined.scope, { id: SCOPE, activated: true, maxConcurrent: 1 });
  joined.startedAt = started ? EXECUTION_TIME : undefined;
  await liveState.create(joined, []);
  return joined;
}

/** What followed from the end of the Launch. */
async function effects() {
  return {
    stored: await history.read(launch._id, ["status", "interruptCause"]),
    archived: doubles.plans.archive.mock.calls.length,
    rows: doubles.metrics.launchRuns.mock.calls.map(([row]) => row.status),
    completions: doubles.metrics.finished.mock.calls.length,
    told: doubles.notify.mock.calls.map(([room, type]) => [room, type]),
    inScope: (await liveState.scopeQueue(SCOPE, 10)).live,
    nextWoken: await liveState.takeWake("launch-next"),
  };
}

beforeEach(async () => {
  resetExecutionDoubles();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  launch = await scoped("launch-test", true);
  launch.options.notify = true;
  await scoped("launch-next", false);
  history.seed({ _id: launch._id });
});

describe("the end of a Launch", () => {
  const ended = ["user:user-test", "launch_ended"];
  const completed = ["user:user-test", "pipeline_done"];

  it.each([
    { status: "done", completions: 1, told: [ended, completed] },
    { status: "error", completions: 0, told: [ended] },
    { status: "interrupted", completions: 0, told: [ended] },
  ] as const)(
    "has all its effects when $status",
    async ({ status, completions, told }) => {
      await launchEnded(launch, status);

      expect(await effects()).toEqual({
        stored: { _id: launch._id, status },
        archived: 1,
        rows: [status],
        completions,
        told,
        inScope: ["launch-next"],
        nextWoken: true,
      });
    }
  );

  it("keeps the first outcome", async () => {
    await launchEnded(launch, "interrupted");

    await launchEnded(launch, "error");

    expect(await effects()).toMatchObject({
      stored: { status: "interrupted" },
      archived: 1,
      rows: ["interrupted"],
      told: [ended],
    });
  });

  it("is recorded when its place in the scope can't be given", async () => {
    spyOnLiveState("leaveScope").mockRejectedValue(new Error("redis down"));

    await launchEnded(launch, "done");

    expect(await effects()).toMatchObject({ archived: 1, rows: ["done"] });
  });

  it("is recorded without its cause when that can't be read", async () => {
    await liveState.interrupt(launch._id, "user");
    spyOnLiveState("interruptCause").mockRejectedValue(new Error("redis down"));

    await launchEnded(launch, "interrupted");

    expect(await effects()).toMatchObject({
      stored: { status: "interrupted" },
      archived: 1,
    });
  });
});

describe("the end of an abandoned Launch", () => {
  it("gives its place in the scope to the next Launch, which it wakes", async () => {
    const later = new Date(EXECUTION_TIME.getTime() + 2 * HOUR);
    vi.setSystemTime(later);
    await liveState.beatWaiting("launch-next");

    const abandoned = await abandonLaunch(launch._id, later);

    expect(abandoned).toBe(true);
    expect(await effects()).toMatchObject({
      rows: ["error"],
      inScope: ["launch-next"],
      nextWoken: true,
    });
  });
});
