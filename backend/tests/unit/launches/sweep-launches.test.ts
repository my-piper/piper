import { history } from "../../helpers/launch-history";
import { liveState, liveStore } from "../../helpers/live-state";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  archive: { plan: vi.fn() },
}));

vi.mock("app/queues", () => ({
  queues: { launches: { archive: doubles.archive } },
}));

const { sweepLaunches } = await import("packages/launches/sweep-launches");

const NOW = EXECUTION_TIME;
const HOUR = 3_600_000;

// unscoped: a scoped Launch joins its scope with a heartbeat
async function live(_id: string) {
  const launch = Object.assign(launchFixture(), { _id });
  launch.scope.activated = false;
  await liveState.create(launch, []);
}

function planned() {
  return doubles.archive.plan.mock.calls.map(([data]) => data);
}

beforeEach(() => {
  liveStore.clear();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  history.clear();
  doubles.archive.plan.mockReset();
  doubles.archive.plan.mockResolvedValue(undefined);
});

describe("sweeping Launches", () => {
  it("archives again an ended Launch without an archive while it is live", async () => {
    await live("ended-live");
    await live("archived");
    const ended = { status: "done", launchedAt: NOW };
    history.seed(
      { _id: "ended-live", ...ended },
      { _id: "ended-gone", ...ended },
      { _id: "archived", ...ended, archived: {} }
    );

    const result = await sweepLaunches(7, NOW);
    await vi.runAllTimersAsync();

    expect(result.unarchived).toBe(1);
    expect(planned()).toEqual([{ launch: "ended-live" }]);
  });

  it("ends a Launch quiet for an hour as abandoned, and leaves active ones", async () => {
    await live("quiet");
    await live("beating");
    await liveState.beat("beating");
    const started = new Date(NOW.getTime() - 2 * HOUR);
    history.seed(
      ...["quiet", "beating", "gone"].map((_id) => ({
        _id,
        launchedAt: started,
        startedAt: started,
      }))
    );

    const result = await sweepLaunches(7, NOW);
    await vi.runAllTimersAsync();

    expect(result.abandoned).toBe(1);
    expect(planned()).toEqual([{ launch: "quiet", abandoned: true }]);
    expect(doubles.archive.plan.mock.calls[0][1]).toMatchObject({
      jobId: `abandon-quiet-${Math.floor(NOW.getTime() / HOUR)}`,
    });
  });

  it("leaves a Launch whose last sign of activity is recent", async () => {
    await live("recent");
    await liveState.planned("recent", NOW.getTime() - 10 * 60_000);
    const started = new Date(NOW.getTime() - 2 * HOUR);
    history.seed({ _id: "recent", launchedAt: started, startedAt: started });

    const result = await sweepLaunches(7, NOW);

    expect(result.abandoned).toBe(0);
  });

  it("deletes the archived Nodes of a Launch deleted while it was archived", async () => {
    history.seed({ _id: "kept", launchedAt: NOW, status: "done" });
    history.seedNode({ launch: "kept", node: "a" });
    history.seedNode({ launch: "deleted", node: "a" });

    const result = await sweepLaunches(7, NOW);

    expect(result.orphaned).toBe(1);
    expect(await history.readNodes("deleted")).toEqual([]);
    expect(await history.readNodes("kept")).toHaveLength(1);
  });

  it("looks only at Launches the retention keeps", async () => {
    await live("ended");
    await live("unended");
    const old = new Date(NOW.getTime() - 7 * 24 * HOUR - 1);
    history.seed(
      { _id: "ended", launchedAt: old, status: "done" },
      { _id: "unended", launchedAt: old }
    );

    const result = await sweepLaunches(7, NOW);

    expect(result).toEqual({ unarchived: 0, abandoned: 0, orphaned: 0 });
  });
});
