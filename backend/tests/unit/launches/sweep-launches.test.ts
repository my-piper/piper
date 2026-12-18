import { liveState, liveStore } from "../../helpers/live-state";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  launches: { find: vi.fn(), distinct: vi.fn() },
  launchNodes: { distinct: vi.fn(), deleteMany: vi.fn() },
  archive: { plan: vi.fn() },
}));

vi.mock("app/mongo", () => ({
  default: { launches: doubles.launches, launchNodes: doubles.launchNodes },
}));
vi.mock("app/queues", () => ({
  queues: { launches: { archive: doubles.archive } },
}));

const { sweepLaunches } = await import("packages/launches/sweep-launches");

const NOW = EXECUTION_TIME;
const HOUR = 3_600_000;

// the Launches each query of the sweep finds: ended ones without an
// archive, and unended ones
let found: { ended: object[]; unended: object[] };

function cursor(documents: object[]) {
  return {
    sort: () => ({
      async *[Symbol.asyncIterator]() {
        yield* documents;
      },
    }),
  };
}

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
  found = { ended: [], unended: [] };
  doubles.archive.plan.mockReset();
  doubles.archive.plan.mockResolvedValue(undefined);
  doubles.launches.find.mockImplementation((filter: { status: unknown }) =>
    cursor(filter.status === null ? found.unended : found.ended)
  );
  doubles.launches.distinct.mockResolvedValue([]);
  doubles.launchNodes.distinct.mockResolvedValue([]);
  doubles.launchNodes.deleteMany.mockReset();
});

describe("sweeping Launches", () => {
  it("archives again an ended Launch without an archive while it is live", async () => {
    await live("ended-live");
    found.ended = [{ _id: "ended-live" }, { _id: "ended-gone" }];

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
    found.unended = ["quiet", "beating", "gone"].map((_id) => ({
      _id,
      launchedAt: started,
      startedAt: started,
    }));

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
    found.unended = [
      { _id: "recent", launchedAt: started, startedAt: started },
    ];

    const result = await sweepLaunches(7, NOW);

    expect(result.abandoned).toBe(0);
  });

  it("deletes the archived Nodes of a Launch deleted while it was archived", async () => {
    doubles.launchNodes.distinct.mockResolvedValue(["kept", "deleted"]);
    doubles.launches.distinct.mockResolvedValue(["kept"]);

    const result = await sweepLaunches(7, NOW);

    expect(result.orphaned).toBe(1);
    expect(doubles.launchNodes.deleteMany).toHaveBeenCalledExactlyOnceWith({
      launch: { $in: ["deleted"] },
    });
  });

  it("finds ended Launches without an archive in the form the partial index serves", async () => {
    await sweepLaunches(7, NOW);

    const [filter] = doubles.launches.find.mock.calls.find(
      ([{ status }]) => status !== null
    );
    expect(filter).toMatchObject({ archived: null });
  });

  it("looks only at Launches the retention keeps", async () => {
    await sweepLaunches(7, NOW);

    const kept = new Date(NOW.getTime() - 7 * 24 * HOUR);
    for (const [filter] of doubles.launches.find.mock.calls) {
      expect(filter.launchedAt.$gte).toEqual(kept);
    }
  });
});
