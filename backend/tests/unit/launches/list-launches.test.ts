import { liveState, liveStore } from "../../helpers/live-state";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { User, UserRole } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  clickhouse: { query: vi.fn() },
  launches: { find: vi.fn() },
  launchesCursor: { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() },
}));

vi.mock("app/clickhouse", () => ({ default: doubles.clickhouse }));
vi.mock("app/mongo", () => ({ default: { launches: doubles.launches } }));

const { listLaunches, listLaunchesWithStatuses, UNFINISHED_SCAN_LIMIT } =
  await import("packages/launches/list-launches");

const admin = new User({ _id: "admin-user", roles: [UserRole.admin] });

// a stored Launch of the list; `cursor` orders the pages
function stored(n: number) {
  return {
    _id: `launch-${n}`,
    cursor: `cursor-${String(n).padStart(4, "0")}`,
    launchedAt: EXECUTION_TIME,
    startedAt: EXECUTION_TIME,
  };
}

function storedRange(from: number, count: number) {
  return Array.from({ length: count }, (_, i) => stored(from + i));
}

// the launches the live state knows as ended: they never match running or stalled
async function end(launches: { _id: string }[]) {
  for (const { _id } of launches) {
    await liveState.markRunRecorded(_id, "done");
  }
}

async function beat(_id: string) {
  await liveState.create(Object.assign(launchFixture(), { _id }), []);
  await liveState.beat(_id);
}

function filterOfRead(call: number) {
  return doubles.launches.find.mock.calls[call][0];
}

function sizeOfRead(call: number) {
  return doubles.launchesCursor.limit.mock.calls[call][0];
}

beforeEach(() => {
  liveStore.clear();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  doubles.clickhouse.query.mockResolvedValue({ json: async () => [] });
  doubles.launches.find.mockReturnValue(doubles.launchesCursor);
  doubles.launchesCursor.sort.mockReturnValue(doubles.launchesCursor);
  doubles.launchesCursor.limit.mockReturnValue(doubles.launchesCursor);
  doubles.launchesCursor.toArray.mockResolvedValue([]);
});

describe("listing Launches by an ended status", () => {
  it("filters the status in the stored Launches with one read", async () => {
    doubles.launchesCursor.toArray.mockResolvedValue(storedRange(1, 2));

    const launches = await listLaunches(admin, {
      status: "error",
      parent: "null",
      project: "project-1",
      cursor: "cursor-0100",
    });

    expect(launches.map(({ _id }) => _id)).toEqual(["launch-1", "launch-2"]);
    expect(doubles.launches.find).toHaveBeenCalledTimes(1);
    expect(filterOfRead(0)).toEqual({
      parent: null,
      "project._id": "project-1",
      status: "error",
      cursor: { $lt: "cursor-0100" },
    });
    expect(sizeOfRead(0)).toBe(20);
  });
});

describe("listing running or stalled Launches", () => {
  it("reads only unfinished Launches", async () => {
    await listLaunchesWithStatuses(admin, {
      status: "running",
      parent: "null",
    });

    expect(filterOfRead(0)).toEqual({
      parent: null,
      status: { $nin: ["done", "error", "interrupted"] },
    });
  });

  it("answers each kept Launch with its status", async () => {
    await beat("launch-1");
    doubles.launchesCursor.toArray.mockResolvedValue(storedRange(1, 2));

    const listed = await listLaunchesWithStatuses(admin, {
      status: "running",
    });

    expect(
      listed.map(({ launch, status }) => [launch._id, status.status])
    ).toEqual([["launch-1", "running"]]);
  });

  it("stops at the limit without reading more", async () => {
    doubles.launchesCursor.toArray.mockResolvedValueOnce(storedRange(1, 2));

    const launches = await listLaunches(admin, {
      status: "stalled",
      limit: 2,
    });

    expect(launches.map(({ _id }) => _id)).toEqual(["launch-1", "launch-2"]);
    expect(doubles.launches.find).toHaveBeenCalledTimes(1);
    expect(sizeOfRead(0)).toBe(2);
  });

  it("keeps reading from the cursor of the last scanned Launch until the limit", async () => {
    await end(storedRange(3, 1));
    doubles.launchesCursor.toArray
      .mockResolvedValueOnce(storedRange(1, 3))
      .mockResolvedValueOnce(storedRange(4, 3));

    const launches = await listLaunches(admin, {
      status: "stalled",
      limit: 3,
    });

    expect(launches.map(({ _id }) => _id)).toEqual([
      "launch-1",
      "launch-2",
      "launch-4",
    ]);
    expect(doubles.launches.find).toHaveBeenCalledTimes(2);
    expect(filterOfRead(1)).toMatchObject({ cursor: { $lt: "cursor-0003" } });
  });

  it("starts after the cursor of the query", async () => {
    await listLaunches(admin, {
      status: "stalled",
      cursor: "cursor-0050",
    });

    expect(filterOfRead(0)).toMatchObject({ cursor: { $lt: "cursor-0050" } });
  });

  it("stops at a short page: there is nothing more to read", async () => {
    doubles.launchesCursor.toArray.mockResolvedValueOnce(storedRange(1, 2));

    const launches = await listLaunches(admin, {
      status: "running",
      limit: 3,
    });

    expect(launches).toEqual([]);
    expect(doubles.launches.find).toHaveBeenCalledTimes(1);
  });

  it("stops after UNFINISHED_SCAN_LIMIT scanned Launches with a short page", async () => {
    const first = storedRange(1, 150);
    const second = storedRange(151, 50);
    await end([...first, ...second]);
    doubles.launchesCursor.toArray
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second)
      .mockResolvedValueOnce(storedRange(201, 20));

    const launches = await listLaunches(admin, {
      status: "running",
      limit: 150,
    });

    expect(UNFINISHED_SCAN_LIMIT).toBe(200);
    expect(launches).toEqual([]);
    expect(doubles.launches.find).toHaveBeenCalledTimes(2);
    expect([sizeOfRead(0), sizeOfRead(1)]).toEqual([150, 50]);
    expect(filterOfRead(1)).toMatchObject({ cursor: { $lt: "cursor-0150" } });
  });
});

describe("listing Launches by origin", () => {
  it("reads only Child Launches for parent child", async () => {
    await listLaunches(admin, { parent: "child", project: "project-1" });

    expect(filterOfRead(0)).toEqual({
      parent: { $ne: null },
      "project._id": "project-1",
    });
  });

  it("reads top-level and Child Launches for parent any", async () => {
    await listLaunches(admin, { parent: "any", project: "project-1" });

    expect(filterOfRead(0)).toEqual({ "project._id": "project-1" });
  });

  it("reads only top-level Launches for parent null", async () => {
    await listLaunches(admin, { parent: "null", project: "project-1" });

    expect(filterOfRead(0)).toEqual({
      parent: null,
      "project._id": "project-1",
    });
  });
});
