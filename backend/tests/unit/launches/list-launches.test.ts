import { history } from "../../helpers/launch-history";
import { liveState, liveStore } from "../../helpers/live-state";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { User, UserRole } from "models/user";
import {
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";

const doubles = vi.hoisted(() => ({
  clickhouse: { query: vi.fn() },
  sentry: { captureException: vi.fn() },
  projects: { find: vi.fn() },
  teams: { find: vi.fn(() => ({ toArray: async () => [] })) },
}));

vi.mock("app/clickhouse", () => ({ default: doubles.clickhouse }));
vi.mock("app/sentry", () => ({ default: doubles.sentry }));
vi.mock("app/mongo", () => ({
  default: {
    projects: doubles.projects,
    // no user has a name
    users: doubles.teams,
    teams: doubles.teams,
  },
}));

const { listLaunches, listLaunchesWithStatuses, UNFINISHED_SCAN_LIMIT } =
  await import("packages/launches/list-launches");

const admin = new User({ _id: "admin-user", roles: [UserRole.admin] });
const stranger = new User({ _id: "stranger", roles: [] });

// a stored Launch of the list: the higher its number, the older it is
function stored(n: number, changes: object = {}) {
  const at = new Date(EXECUTION_TIME.getTime() - n * 1000);
  return {
    _id: `launch-${n}`,
    cursor: cursorOf(n),
    launchedAt: at,
    startedAt: at,
    ...changes,
  };
}

function cursorOf(n: number) {
  return `cursor-${String(9999 - n)}`;
}

function storedRange(from: number, count: number, changes: object = {}) {
  return Array.from({ length: count }, (_, i) => stored(from + i, changes));
}

const idsOf = (launches: { _id: string }[]) => launches.map(({ _id }) => _id);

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

let list: MockInstance<typeof history.list>;

beforeEach(() => {
  history.clear();
  liveStore.clear();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  doubles.clickhouse.query.mockResolvedValue({ json: async () => [] });
  list = vi.spyOn(history, "list");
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
  it("answers the Launches that ended with it in one read", async () => {
    const wanted = { status: "error", project: { _id: "project-1" } };
    history.seed(
      stored(1, wanted),
      stored(2, { ...wanted, status: "done" }),
      stored(3, { ...wanted, project: { _id: "project-2" } }),
      stored(4, { ...wanted, parent: "launch-1" }),
      stored(5, wanted),
      stored(6, wanted)
    );

    const launches = await listLaunches(admin, {
      status: "error",
      parent: "null",
      project: "project-1",
      cursor: cursorOf(1),
    });

    expect(idsOf(launches)).toEqual(["launch-5", "launch-6"]);
    expect(list).toHaveBeenCalledOnce();
  });

  it("answers a page of 20 by default", async () => {
    history.seed(...storedRange(1, 21));

    const launches = await listLaunches(admin, {});

    expect(launches).toHaveLength(20);
  });
});

describe("listing running or stalled Launches", () => {
  it("answers each kept Launch with its status", async () => {
    await beat("launch-1");
    await beat("launch-3");
    history.seed(stored(1), stored(2), stored(3, { status: "done" }));

    const listed = await listLaunchesWithStatuses(admin, {
      status: "running",
    });

    expect(
      listed.map(({ launch, status }) => [launch._id, status.status])
    ).toEqual([["launch-1", "running"]]);
  });

  it("stops at the limit without reading more", async () => {
    history.seed(...storedRange(1, 3));

    const launches = await listLaunches(admin, {
      status: "stalled",
      limit: 2,
    });

    expect(idsOf(launches)).toEqual(["launch-1", "launch-2"]);
    expect(list).toHaveBeenCalledOnce();
  });

  it("keeps reading after the last scanned Launch until the limit", async () => {
    history.seed(...storedRange(1, 6));
    await end(storedRange(3, 1));

    const launches = await listLaunches(admin, {
      status: "stalled",
      limit: 3,
    });

    expect(idsOf(launches)).toEqual(["launch-1", "launch-2", "launch-4"]);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("starts after the cursor of the query", async () => {
    history.seed(...storedRange(1, 3));

    const launches = await listLaunches(admin, {
      status: "stalled",
      cursor: cursorOf(2),
    });

    expect(idsOf(launches)).toEqual(["launch-3"]);
  });

  it("stops at a short page: there is nothing more to read", async () => {
    history.seed(...storedRange(1, 2));

    const launches = await listLaunches(admin, {
      status: "running",
      limit: 3,
    });

    expect(launches).toEqual([]);
    expect(list).toHaveBeenCalledOnce();
  });

  it("stops after UNFINISHED_SCAN_LIMIT scanned Launches with a short page", async () => {
    history.seed(...storedRange(1, 220));
    await end(storedRange(1, 200));
    await beat("launch-201");

    const launches = await listLaunches(admin, {
      status: "running",
      limit: 150,
    });

    expect(UNFINISHED_SCAN_LIMIT).toBe(200);
    expect(launches).toEqual([]);
    expect(list.mock.calls.map(([{ limit }]) => limit)).toEqual([150, 50]);
  });
});

describe("listing Launches by origin", () => {
  it.each([
    { parent: "child", launches: ["launch-2"] },
    { parent: "any", launches: ["launch-1", "launch-2"] },
    { parent: "null", launches: ["launch-1"] },
    { parent: "launch-1", launches: ["launch-2"] },
    { parent: undefined, launches: ["launch-1"] },
  ])("answers $launches for parent $parent", async ({ parent, launches }) => {
    history.seed(stored(1), stored(2, { parent: "launch-1" }));

    const listed = await listLaunches(admin, { parent });

    expect(idsOf(listed)).toEqual(launches);
  });
});

describe("listing Launches since a time", () => {
  it("answers only the Launches started at or after it", async () => {
    history.seed(...storedRange(1, 4));

    const launches = await listLaunches(admin, {
      since: stored(3).launchedAt,
      cursor: cursorOf(1),
    });

    expect(idsOf(launches)).toEqual(["launch-2", "launch-3"]);
  });
});

describe("listing Launches by an Error Group", () => {
  it.each([
    { query: { failedNode: "a", signature: "boom" }, launches: [1, 2] },
    { query: { failedNode: "", signature: "abandoned" }, launches: [3] },
    { query: { failedNode: "a" }, launches: [1, 2, 4] },
    { query: { signature: "boom" }, launches: [1, 2, 4] },
    {
      query: { failedNode: "a", signature: "boom", kind: "user" as const },
      launches: [1],
    },
    {
      query: { failedNode: "a", signature: "boom", kind: "app" as const },
      launches: [2],
    },
  ])(
    "answers the Launches with one failure matching $query",
    async ({ query, launches }) => {
      const failed = (n: number, ...failures: object[]) =>
        stored(n, { status: "error", failures });
      history.seed(
        failed(1, { node: "a", signature: "boom", kind: "user" }),
        failed(2, { node: "a", signature: "boom" }),
        failed(3, { node: "", signature: "abandoned", kind: "app" }),
        // no single failure is both
        failed(
          4,
          { node: "a", signature: "other" },
          { node: "b", signature: "boom" }
        )
      );

      const listed = await listLaunches(admin, { status: "error", ...query });

      expect(idsOf(listed)).toEqual(launches.map((n) => `launch-${n}`));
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
    history.seed(storedChild());

    const [launch] = await listLaunches(admin, { parent: "child" });

    expect(launch.caller).toEqual({
      project: "caller-project",
      title: "Calling project",
      node: "call_node",
    });
  });

  it("hides the title of a Project the user may not open", async () => {
    history.seed({
      ...storedChild(),
      launchedBy: { _id: "stranger" },
    });

    const [launch] = await listLaunches(stranger, { parent: "child" });

    expect(launch.caller).toEqual({
      project: "caller-project",
      title: undefined,
      node: "call_node",
    });
  });

  it("leaves a Child Launch whose last caller names no node without a caller", async () => {
    history.seed({ ...storedChild(), callers: ["no-node"] });

    const [launch] = await listLaunches(admin, { parent: "child" });

    expect(launch.caller).toBeUndefined();
  });

  it("leaves a top-level Launch without a caller", async () => {
    history.seed(stored(1));

    const [launch] = await listLaunches(admin, { parent: "any" });

    expect(launch.caller).toBeUndefined();
    expect(doubles.projects.find).not.toHaveBeenCalled();
  });
});

describe("the duration of listed Launches", () => {
  it("reads the durations of the ended Launches of a page in one query", async () => {
    await end(storedRange(1, 2));
    history.seed(...storedRange(1, 3));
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
      since: Math.floor(stored(2).launchedAt.getTime() / 1000) - 300,
      launches: ["launch-1", "launch-2"],
    });
  });

  it("answers the page without durations when ClickHouse fails", async () => {
    await end(storedRange(1, 2));
    history.seed(...storedRange(1, 2));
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
    history.seed(...storedRange(1, 1));

    await listLaunchesWithStatuses(admin, { status: "running" });

    expect(doubles.clickhouse.query).not.toHaveBeenCalled();
  });
});
