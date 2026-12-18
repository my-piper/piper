import { liveState, liveStore } from "../../helpers/live-state";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { DataError, UnauthorizedError } from "types/errors";
import { LaunchStatus } from "models/launch-status";
import { LAUNCH_HEARTBEAT } from "packages/launches/live-state/keys";
import type { Command } from "packages/launches/live-state/store";
import { User } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  launches: { find: vi.fn(), findOne: vi.fn() },
  launchesCursor: { toArray: vi.fn() },
  // the user's Teams and the Projects they may open: none
  none: { find: vi.fn(), findOne: vi.fn() },
  noneCursor: { toArray: vi.fn() },
}));

vi.mock("app/mongo", () => ({
  default: {
    launches: doubles.launches,
    projects: doubles.none,
    teams: doubles.none,
  },
}));

const { getLaunchStatuses, resolveLaunchStatuses } = await import(
  "packages/launches/launch-status"
);

const NOW = EXECUTION_TIME.getTime();
const GRACE = 300_000;

// a listed Launch that started at EXECUTION_TIME
function listed(_id: string) {
  return { _id, launchedAt: EXECUTION_TIME, startedAt: EXECUTION_TIME };
}

// unscoped: a scoped Launch joins its scope with a heartbeat
async function storeLaunch(_id: string) {
  const launch = Object.assign(launchFixture(), { _id });
  launch.scope.activated = false;
  await liveState.create(launch, []);
}

async function statusAt(_id: string, now: number) {
  return (await resolveLaunchStatuses([listed(_id)], now)).get(_id);
}

beforeEach(() => {
  liveStore.clear();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  doubles.launches.find.mockReturnValue(doubles.launchesCursor);
  doubles.launches.findOne.mockResolvedValue(null);
  doubles.none.find.mockReturnValue(doubles.noneCursor);
  doubles.noneCursor.toArray.mockResolvedValue([]);
  doubles.none.findOne.mockResolvedValue(null);
});

describe("resolving Launch statuses", () => {
  it.each([
    { status: "done" as const },
    { status: "error" as const },
    { status: "interrupted" as const },
  ])("answers the recorded $status of an ended launch", async ({ status }) => {
    await storeLaunch("launch-1");
    await liveState.beat("launch-1");
    await liveState.markRunRecorded("launch-1", status);

    const resolved = await statusAt("launch-1", NOW);

    expect(resolved).toEqual(
      new LaunchStatus({ _id: "launch-1", status, activeUntil: null })
    );
  });

  it("answers interrupted before the interrupted run is recorded", async () => {
    await storeLaunch("launch-1");
    await liveState.interrupt("launch-1", "user");

    const resolved = await statusAt("launch-1", NOW);

    expect(resolved).toEqual(
      new LaunchStatus({
        _id: "launch-1",
        status: "interrupted",
        activeUntil: null,
        interruptCause: "user",
      })
    );
  });

  it("answers the first cause of a launch interrupted twice", async () => {
    await storeLaunch("launch-1");
    await liveState.interrupt("launch-1", "sibling_failed");
    await liveState.interrupt("launch-1", "user");
    await liveState.markRunRecorded("launch-1", "interrupted");

    const resolved = await statusAt("launch-1", NOW);

    expect(resolved.interruptCause).toBe("sibling_failed");
  });

  it.each([
    // a failed Launch is stopped once its error run is recorded
    { status: "error" as const, cause: "failed" as const },
    // a Launch finished on its awaited outputs stops its other Nodes
    { status: "done" as const, cause: "outputs_awaited" as const },
  ])(
    "answers no cause for a stopped launch that ended $status",
    async ({ status, cause }) => {
      await storeLaunch("launch-1");
      await liveState.markRunRecorded("launch-1", status);
      await liveState.interrupt("launch-1", cause);

      const resolved = await statusAt("launch-1", NOW);

      expect(resolved).toEqual(
        new LaunchStatus({ _id: "launch-1", status, activeUntil: null })
      );
    }
  );

  it.each([
    {
      name: "the stored cause of an expired interrupted launch",
      stored: { status: "interrupted" as const, interruptCause: "agent" },
      expected: {
        status: "interrupted" as const,
        interruptCause: "agent" as const,
      },
    },
    {
      name: "no cause for one interrupted before causes were kept",
      stored: { status: "interrupted" as const },
      expected: { status: "interrupted" as const },
    },
    {
      name: "no cause for a stored value outside the set",
      stored: { status: "interrupted" as const, interruptCause: "whatever" },
      expected: { status: "interrupted" as const },
    },
    {
      name: "no cause for an expired launch that ended otherwise",
      stored: { status: "error" as const, interruptCause: "failed" },
      expected: { status: "error" as const },
    },
  ])("answers $name", async ({ stored, expected }) => {
    const launch = { ...listed("expired"), ...stored } as Parameters<
      typeof resolveLaunchStatuses
    >[0][number];

    const resolved = (await resolveLaunchStatuses([launch], NOW)).get(
      "expired"
    );

    expect(resolved).toEqual(
      new LaunchStatus({ _id: "expired", activeUntil: null, ...expected })
    );
  });

  it("answers the status an expired launch stored, else stalled", async () => {
    await storeLaunch("live");
    await liveState.beat("live");

    const resolved = await resolveLaunchStatuses(
      [
        listed("live"),
        { ...listed("expired-done"), status: "done" as const },
        { ...listed("expired-error"), status: "error" as const },
        listed("expired-unknown"),
      ],
      NOW
    );

    expect([...resolved.values()].map(({ status }) => status)).toEqual([
      "running",
      "done",
      "error",
      "stalled",
    ]);
  });

  it("answers the stored status of a launch that showed activity after it was archived", async () => {
    await storeLaunch("launch-1");
    await liveState.interrupt("launch-1", "caller_ended");
    await liveState.markRunRecorded("launch-1", "interrupted");
    liveStore.clear();
    await liveState.planned("launch-1", NOW);

    const resolved = await resolveLaunchStatuses(
      [{ ...listed("launch-1"), status: "interrupted" as const }],
      NOW + 30_001 + GRACE
    );

    expect(resolved.get("launch-1")).toEqual(
      new LaunchStatus({
        _id: "launch-1",
        status: "interrupted",
        activeUntil: null,
      })
    );
  });

  it("keeps the stored error of a failed launch that was interrupted", async () => {
    await storeLaunch("launch-1");
    await liveState.interrupt("launch-1", "failed");

    const resolved = await resolveLaunchStatuses(
      [{ ...listed("launch-1"), status: "error" as const }],
      NOW
    );

    expect(resolved.get("launch-1").status).toBe("error");
  });

  it.each([
    { name: "while active", now: NOW, status: "running" as const },
    {
      name: "within the grace",
      now: NOW + 30_000 + GRACE,
      status: "running" as const,
    },
    {
      name: "past the grace",
      now: NOW + 30_001 + GRACE,
      status: "stalled" as const,
    },
  ])("reads a live launch $name as $status", async ({ now, status }) => {
    await storeLaunch("launch-1");
    await liveState.beat("launch-1");

    const resolved = await statusAt("launch-1", now);

    expect(resolved).toEqual(
      new LaunchStatus({
        _id: "launch-1",
        status,
        activeUntil: new Date(NOW + 30_000),
      })
    );
  });

  it("keeps a launch running while a repeat is due later than the grace", async () => {
    await storeLaunch("launch-1");
    await liveState.nodeRepeats(
      "launch-1",
      "echo_node",
      "job-1",
      {
        dueAt: NOW + 2 * GRACE,
      },
      null
    );

    const resolved = await statusAt("launch-1", NOW + GRACE + 60_000);

    expect(resolved.status).toBe("running");
  });

  // a heartbeat as an older deploy wrote it, without active-until
  const HEARTBEAT: Command[] = [
    {
      op: "set",
      key: LAUNCH_HEARTBEAT("launch-1"),
      value: EXECUTION_TIME.toISOString(),
    },
  ];

  it.each([
    {
      name: "started within the grace",
      stored: [],
      now: NOW + GRACE,
      status: "running" as const,
    },
    {
      name: "with a heartbeat",
      stored: HEARTBEAT,
      now: NOW + 2 * GRACE,
      status: "running" as const,
    },
    {
      name: "started before the grace without a heartbeat",
      stored: [],
      now: NOW + GRACE + 1,
      status: "stalled" as const,
    },
  ])(
    "reads a live launch without active-until $name as $status",
    async ({ stored, now, status }) => {
      await storeLaunch("launch-1");
      await liveStore.exec(stored);

      const resolved = await statusAt("launch-1", now);

      expect(resolved).toEqual(
        new LaunchStatus({ _id: "launch-1", status, activeUntil: null })
      );
    }
  );
});

describe("the statuses a user asks for", () => {
  const OWNER = new User({ _id: "owner-user" });

  it("answers the visible launches in the order asked", async () => {
    await storeLaunch("a");
    await storeLaunch("b");
    await liveState.markRunRecorded("b", "done");
    doubles.launchesCursor.toArray.mockResolvedValue([
      listed("b"),
      listed("a"),
    ]);

    const statuses = await getLaunchStatuses(OWNER, ["a", "hidden", "b", "a"]);

    expect(statuses.map(({ _id, status }) => [_id, status])).toEqual([
      ["a", "running"],
      ["b", "done"],
    ]);
    expect(doubles.launches.find.mock.calls[0][0]).toMatchObject({
      _id: { $in: ["a", "hidden", "b"] },
      $or: expect.arrayContaining([{ "launchedBy._id": "owner-user" }]),
    });
  });

  it("answers a Child Launch readable through its parent", async () => {
    await storeLaunch("child");
    doubles.launchesCursor.toArray.mockResolvedValue([]);
    doubles.launches.findOne.mockImplementation(
      async ({ _id }) =>
        ({
          child: {
            ...listed("child"),
            parent: "parent",
            launchedBy: { _id: "launcher-user" },
            project: { _id: "deploy-project" },
          },
          parent: { _id: "parent", launchedBy: { _id: "owner-user" } },
        })[_id] ?? null
    );

    const statuses = await getLaunchStatuses(OWNER, ["child", "hidden"]);

    expect(statuses.map(({ _id, status }) => [_id, status])).toEqual([
      ["child", "running"],
    ]);
  });

  it("refuses more than 100 launches at once", async () => {
    const ids = Array.from({ length: 101 }, (_, i) => `launch-${i}`);

    const asking = getLaunchStatuses(OWNER, ids);

    await expect(asking).rejects.toBeInstanceOf(DataError);
    expect(doubles.launches.find).not.toHaveBeenCalled();
  });

  it("refuses an anonymous user", async () => {
    const asking = getLaunchStatuses(undefined, ["a"]);

    await expect(asking).rejects.toBeInstanceOf(UnauthorizedError);
  });
});
