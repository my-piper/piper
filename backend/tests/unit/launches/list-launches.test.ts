import { liveState, liveStore } from "../../helpers/live-state";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { User, UserRole } from "models/user";
import { ulid } from "ulid";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  clickhouse: { query: vi.fn() },
  sentry: { captureException: vi.fn() },
  launches: { find: vi.fn() },
  launchesCursor: { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() },
  projects: { find: vi.fn() },
  teams: { find: vi.fn(() => ({ toArray: async () => [] })) },
}));

vi.mock("app/clickhouse", () => ({ default: doubles.clickhouse }));
vi.mock("app/sentry", () => ({ default: doubles.sentry }));
vi.mock("app/mongo", () => ({
  default: {
    launches: doubles.launches,
    projects: doubles.projects,
    teams: doubles.teams,
  },
}));

const { listLaunches, listLaunchesWithStatuses, UNFINISHED_SCAN_LIMIT } =
  await import("packages/launches/list-launches");

const admin = new User({ _id: "admin-user", roles: [UserRole.admin] });
const stranger = new User({ _id: "stranger", roles: [] });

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
  doubles.projects.find.mockReturnValue({
    toArray: async () => [
      {
        _id: "caller-project",
        title: "Calling project",
        createdBy: { _id: "owner" },
      },
    ],
  });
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

describe("listing Launches since a time", () => {
  it("reads only the Launches started at or after it", async () => {
    const since = new Date("2026-12-07T12:00:00Z");

    await listLaunches(admin, { parent: "any", project: "project-1", since });

    expect(filterOfRead(0)).toEqual({
      "project._id": "project-1",
      launchedAt: { $gte: since },
    });
  });
});

describe("listing Launches by an Error Group", () => {
  it.each([
    {
      query: { failedNode: "node_one", signature: "Timeout after <n>s" },
      failure: { node: "node_one", signature: "Timeout after <n>s" },
    },
    {
      query: { failedNode: "", signature: "The launch was abandoned" },
      failure: { node: "", signature: "The launch was abandoned" },
    },
    { query: { failedNode: "node_one" }, failure: { node: "node_one" } },
    { query: { signature: "boom" }, failure: { signature: "boom" } },
    {
      query: { failedNode: "a", signature: "Bad input", kind: "user" as const },
      failure: { node: "a", signature: "Bad input", kind: "user" },
    },
    {
      query: { failedNode: "a", signature: "boom", kind: "app" as const },
      failure: { node: "a", signature: "boom", kind: { $in: ["app", null] } },
    },
  ])(
    "reads the Launches with one failure matching $query",
    async ({ query, failure }) => {
      await listLaunches(admin, {
        parent: "any",
        project: "project-1",
        status: "error",
        ...query,
      });

      expect(filterOfRead(0)).toEqual({
        "project._id": "project-1",
        status: "error",
        failures: { $elemMatch: failure },
      });
    }
  );
});

describe("the caller of a Child Launch", () => {
  function storedChild() {
    return {
      ...stored(1),
      parent: "parent-1",
      callers: ["caller-project:call_node"],
    };
  }

  it("names the calling Project and Node with its title", async () => {
    doubles.launchesCursor.toArray.mockResolvedValue([storedChild()]);

    const [launch] = await listLaunches(admin, { parent: "child" });

    expect(launch.caller).toEqual({
      project: "caller-project",
      title: "Calling project",
      node: "call_node",
    });
  });

  it("hides the title of a Project the user may not open", async () => {
    doubles.launchesCursor.toArray.mockResolvedValue([storedChild()]);

    const [launch] = await listLaunches(stranger, { parent: "child" });

    expect(launch.caller).toEqual({
      project: "caller-project",
      title: undefined,
      node: "call_node",
    });
  });

  it("leaves a Child Launch whose last caller names no node without a caller", async () => {
    doubles.launchesCursor.toArray.mockResolvedValue([
      { ...storedChild(), callers: ["no-node"] },
    ]);

    const [launch] = await listLaunches(admin, { parent: "child" });

    expect(launch.caller).toBeUndefined();
  });

  it("leaves a top-level Launch without a caller", async () => {
    doubles.launchesCursor.toArray.mockResolvedValue([stored(1)]);

    const [launch] = await listLaunches(admin, { parent: "any" });

    expect(launch.caller).toBeUndefined();
    expect(doubles.projects.find).not.toHaveBeenCalled();
  });
});

describe("a page after a cursor", () => {
  const AT = new Date("2026-12-07T12:00:00Z");
  const CURSOR = ulid(AT.getTime());

  it("bounds the launch time by the cursor's time, so the index range starts there", async () => {
    await listLaunches(admin, { parent: "null", cursor: CURSOR });

    expect(filterOfRead(0)).toEqual({
      parent: null,
      cursor: { $lt: CURSOR },
      launchedAt: { $lte: AT },
    });
  });

  it("keeps a since bound beside the cursor's", async () => {
    const since = new Date("2026-12-01T00:00:00Z");

    await listLaunches(admin, { parent: "null", since, cursor: CURSOR });

    expect(filterOfRead(0)).toMatchObject({
      launchedAt: { $gte: since, $lte: AT },
    });
  });

  it("bounds the later reads of running Launches by their cursors too", async () => {
    const last = { ...stored(3), cursor: ulid(AT.getTime() - 5000) };
    doubles.launchesCursor.toArray
      .mockResolvedValueOnce([stored(1), stored(2), last])
      .mockResolvedValueOnce([]);

    await listLaunches(admin, { status: "running", limit: 3 });

    expect(filterOfRead(1)).toMatchObject({
      cursor: { $lt: last.cursor },
      launchedAt: { $lte: new Date(AT.getTime() - 5000) },
    });
  });
});

describe("the duration of listed Launches", () => {
  it("reads the durations of the ended Launches of a page in one query", async () => {
    await end(storedRange(1, 2));
    doubles.launchesCursor.toArray.mockResolvedValue(storedRange(1, 3));
    doubles.clickhouse.query.mockResolvedValue({
      json: async () => [{ launch: "launch-2", fromStart: 7 }],
    });

    const listed = await listLaunchesWithStatuses(admin, { parent: "any" });

    expect(
      listed.map(({ launch, fromStart }) => [launch._id, fromStart])
    ).toEqual([
      ["launch-1", undefined],
      ["launch-2", 7],
      ["launch-3", undefined],
    ]);
    expect(doubles.clickhouse.query).toHaveBeenCalledTimes(1);
    expect(doubles.clickhouse.query.mock.calls[0][0].query_params).toEqual({
      since: Math.floor(EXECUTION_TIME.getTime() / 1000) - 300,
      launches: ["launch-1", "launch-2"],
    });
  });

  it("answers the page without durations when ClickHouse fails", async () => {
    await end(storedRange(1, 2));
    doubles.launchesCursor.toArray.mockResolvedValue(storedRange(1, 2));
    const error = new Error("socket hang up");
    doubles.clickhouse.query.mockRejectedValue(error);

    const listed = await listLaunchesWithStatuses(admin, { parent: "any" });

    expect(
      listed.map(({ launch, fromStart }) => [launch._id, fromStart])
    ).toEqual([
      ["launch-1", undefined],
      ["launch-2", undefined],
    ]);
    expect(doubles.sentry.captureException).toHaveBeenCalledWith(error);
  });

  it("asks ClickHouse nothing for a page of running Launches", async () => {
    await beat("launch-1");
    doubles.launchesCursor.toArray.mockResolvedValue(storedRange(1, 1));

    await listLaunchesWithStatuses(admin, { status: "running" });

    expect(doubles.clickhouse.query).not.toHaveBeenCalled();
  });
});
