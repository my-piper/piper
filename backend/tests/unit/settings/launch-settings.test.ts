import "../../helpers/live-state";
import { history } from "../../helpers/launch-history";
import { storeTestRuns } from "../../helpers/test-run-store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { settings, testRuns, users, redis, subscriber } = vi.hoisted(() => {
  const subscriber = {
    on: vi.fn(),
    connect: vi.fn(),
    subscribe: vi.fn(),
  };
  return {
    settings: {
      findOne: vi.fn(),
      insertOne: vi.fn(),
      findOneAndUpdate: vi.fn(),
    },
    testRuns: {
      insertOne: vi.fn(),
      findOne: vi.fn(),
      find: vi.fn(),
      updateOne: vi.fn(),
      findOneAndUpdate: vi.fn(),
      deleteOne: vi.fn(),
      deleteMany: vi.fn(),
      aggregate: vi.fn(),
    },
    users: { find: vi.fn() },
    redis: { publish: vi.fn(), duplicate: vi.fn(() => subscriber) },
    subscriber,
  };
});

vi.mock("app/mongo", () => ({
  default: { settings, testRuns, users },
}));
vi.mock("app/redis", () => ({ default: redis }));

const NOW = new Date("2026-11-30T12:00:00.000Z");
const DAY = 86_400;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date", "setInterval"] });
  vi.setSystemTime(NOW);
  settings.findOne.mockResolvedValue(null);
  settings.insertOne.mockResolvedValue({ acknowledged: true });
  // answers the document stored before, as `returnDocument: "before"`
  settings.findOneAndUpdate.mockImplementation(() => settings.findOne());
  history.clear();
  users.find.mockReturnValue({ toArray: async () => [] });
  redis.duplicate.mockReturnValue(subscriber);
  storeTestRuns(testRuns);
});

afterEach(async () => {
  const { setLaunchKeepDays } = await import(
    "packages/launches/live-state/keys"
  );
  setLaunchKeepDays(7);
  vi.useRealTimers();
});

async function service() {
  return import("packages/settings/launch-settings");
}

async function keys() {
  return import("packages/launches/live-state/keys");
}

// Launches by when they were launched and how they ended, if they did
function seedLaunches(...launches: { launchedAt: string; status?: string }[]) {
  history.seed(
    ...launches.map(({ launchedAt, status }, i) => ({
      _id: `launch-${i + 1}`,
      launchedAt: new Date(launchedAt),
      ...(status && { status }),
    }))
  );
}

function seedTestRuns(count: number) {
  return storeTestRuns(
    testRuns,
    ...Array.from({ length: count }, (_, i) => ({
      _id: `run-${i + 1}`,
      project: "project-a",
      target: "canvas",
      full: true,
      status: "passed",
    }))
  );
}

describe("loading the launch settings", () => {
  it("keeps Launches for 7 days while nothing is stored", async () => {
    const { loadLaunchSettings } = await service();

    const result = await loadLaunchSettings();

    expect(result.keepDays).toBe(7);
    expect(settings.insertOne).not.toHaveBeenCalled();
  });

  it("answers the stored document", async () => {
    settings.findOne.mockResolvedValue({
      _id: "launches",
      keepDays: 30,
      updatedBy: "admin-user",
    });
    const { loadLaunchSettings } = await service();

    const result = await loadLaunchSettings();

    expect(result).toMatchObject({ keepDays: 30, updatedBy: "admin-user" });
  });

  it.each([{ stored: 0 }, { stored: -3 }, { stored: 91 }, { stored: 2.5 }])(
    "keeps Launches for 7 days when the stored $stored is out of range",
    async ({ stored }) => {
      settings.findOne.mockResolvedValue({ _id: "launches", keepDays: stored });
      const { loadLaunchSettings } = await service();

      const result = await loadLaunchSettings();

      expect(result.keepDays).toBe(7);
    }
  );

  it.each([
    { document: null },
    { document: { _id: "launches", keepDays: 30 } },
    { document: { _id: "launches", keepTestRuns: null } },
    { document: { _id: "launches", keepTestRuns: 0 } },
    { document: { _id: "launches", keepTestRuns: 51 } },
    { document: { _id: "launches", keepTestRuns: 2.5 } },
    { document: { _id: "launches", keepTestRuns: "x" } },
  ])("keeps 5 Test Runs for the stored $document", async ({ document }) => {
    settings.findOne.mockResolvedValue(document);
    const { keepTestRuns } = await service();

    const result = await keepTestRuns();

    expect(result).toBe(5);
  });

  it.each([{ stored: 1 }, { stored: 50 }])(
    "keeps the stored $stored Test Runs",
    async ({ stored }) => {
      settings.findOne.mockResolvedValue({
        _id: "launches",
        keepTestRuns: stored,
      });
      const { keepTestRuns } = await service();

      const result = await keepTestRuns();

      expect(result).toBe(stored);
    }
  );

  it.each([{ legacy: "1" }, { legacy: "14" }, { legacy: "90" }])(
    "seeds from MAX_STORE_LAUNCH_DAYS=$legacy and tells every process",
    async ({ legacy }) => {
      vi.stubEnv("MAX_STORE_LAUNCH_DAYS", legacy);
      settings.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({
        _id: "launches",
        keepDays: Number(legacy),
        updatedBy: "env",
      });
      const { loadLaunchSettings } = await service();

      const result = await loadLaunchSettings();

      expect(settings.insertOne).toHaveBeenCalledWith({
        _id: "launches",
        keepDays: Number(legacy),
        updatedAt: NOW,
        updatedBy: "env",
      });
      expect(redis.publish).toHaveBeenCalledWith(
        "settings:changed",
        "launches"
      );
      expect(result).toMatchObject({
        keepDays: Number(legacy),
        updatedBy: "env",
      });
    }
  );

  it.each([
    { legacy: undefined },
    { legacy: "" },
    { legacy: "0" },
    { legacy: "91" },
    { legacy: "2.5" },
    { legacy: "x" },
  ])("does not seed from MAX_STORE_LAUNCH_DAYS=$legacy", async ({ legacy }) => {
    vi.stubEnv("MAX_STORE_LAUNCH_DAYS", legacy);
    const { loadLaunchSettings } = await service();

    const result = await loadLaunchSettings();

    expect(settings.insertOne).not.toHaveBeenCalled();
    expect(redis.publish).not.toHaveBeenCalled();
    expect(result.keepDays).toBe(7);
  });

  it("does not seed over a stored document", async () => {
    vi.stubEnv("MAX_STORE_LAUNCH_DAYS", "14");
    settings.findOne.mockResolvedValue({ _id: "launches", keepDays: 30 });
    const { loadLaunchSettings } = await service();

    const result = await loadLaunchSettings();

    expect(settings.insertOne).not.toHaveBeenCalled();
    expect(result.keepDays).toBe(30);
  });

  it("reads the document another process stored first", async () => {
    vi.stubEnv("MAX_STORE_LAUNCH_DAYS", "14");
    settings.insertOne.mockRejectedValue(
      Object.assign(new Error("duplicate key"), { code: 11000 })
    );
    settings.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ _id: "launches", keepDays: 30 });
    const { loadLaunchSettings } = await service();

    const result = await loadLaunchSettings();

    expect(result.keepDays).toBe(30);
    expect(redis.publish).not.toHaveBeenCalled();
  });

  it("fails on another insert error", async () => {
    vi.stubEnv("MAX_STORE_LAUNCH_DAYS", "14");
    settings.insertOne.mockRejectedValue(new Error("mongo down"));
    const { loadLaunchSettings } = await service();

    const result = loadLaunchSettings();

    await expect(result).rejects.toThrow("mongo down");
  });
});

describe("describing the launch settings", () => {
  it("counts the ended Launches older than the stored days", async () => {
    settings.findOne.mockResolvedValue({
      _id: "launches",
      keepDays: 10,
      updatedAt: NOW,
      updatedBy: "admin-user",
    });
    seedLaunches(
      { launchedAt: "2026-11-20T11:59:59.999Z", status: "done" },
      { launchedAt: "2026-11-19T12:00:00.000Z", status: "error" },
      { launchedAt: "2026-11-01T12:00:00.000Z", status: "interrupted" },
      // not ended, and not older than 10 days
      { launchedAt: "2026-11-01T12:00:00.000Z" },
      { launchedAt: "2026-11-20T12:00:00.000Z", status: "done" }
    );
    users.find.mockReturnValue({
      toArray: async () => [{ _id: "admin-user", name: "Ada" }],
    });
    const { describeLaunchSettings } = await service();

    const view = await describeLaunchSettings();

    expect(view).toMatchObject({
      keepDays: 10,
      deletable: 3,
      updatedAt: NOW,
      updatedBy: { _id: "admin-user", name: "Ada" },
    });
  });

  it("counts for the given days while showing the stored ones", async () => {
    settings.findOne.mockResolvedValue({ _id: "launches", keepDays: 10 });
    seedLaunches(
      { launchedAt: "2026-11-28T11:59:59.999Z", status: "done" },
      { launchedAt: "2026-11-28T12:00:00.000Z", status: "done" }
    );
    const { describeLaunchSettings } = await service();

    const view = await describeLaunchSettings(2);

    expect(view).toMatchObject({ keepDays: 10, deletable: 1 });
  });

  it.each([
    { given: undefined, deletableTestRuns: 2 },
    { given: 1, deletableTestRuns: 5 },
  ])(
    "counts $deletableTestRuns Test Runs for keeping $given, showing the stored 4",
    async ({ given, deletableTestRuns }) => {
      settings.findOne.mockResolvedValue({
        _id: "launches",
        keepTestRuns: 4,
      });
      const runs = seedTestRuns(6);
      const { describeLaunchSettings } = await service();

      const view = await describeLaunchSettings(undefined, given);

      expect(view).toMatchObject({ keepTestRuns: 4, deletableTestRuns });
      expect(runs.size).toBe(6);
    }
  );

  it("has no author before anyone changed the settings", async () => {
    const { describeLaunchSettings } = await service();

    const view = await describeLaunchSettings();

    expect(view.updatedBy).toBeUndefined();
  });
});

describe("updating the launch settings", () => {
  it("stores them, applies them here, tells every process and counts for them", async () => {
    settings.findOne.mockResolvedValue({ _id: "launches", keepDays: 7 });
    seedLaunches(
      { launchedAt: "2026-11-27T11:59:59.999Z", status: "done" },
      { launchedAt: "2026-11-27T12:00:00.000Z", status: "done" }
    );
    users.find.mockReturnValue({
      toArray: async () => [{ _id: "admin-user", name: "Ada" }],
    });
    const { updateLaunchSettings } = await service();
    const { launchExpired } = await keys();

    const view = await updateLaunchSettings("admin-user", { keepDays: 3 });

    expect(settings.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: "launches" },
      { $set: { keepDays: 3, updatedAt: NOW, updatedBy: "admin-user" } },
      { upsert: true, returnDocument: "before" }
    );
    expect(launchExpired()).toBe(3 * DAY);
    expect(redis.publish).toHaveBeenCalledWith("settings:changed", "launches");
    expect(view).toMatchObject({
      keepDays: 3,
      deletable: 1,
      updatedAt: NOW,
      updatedBy: { _id: "admin-user", name: "Ada" },
    });
  });
});

describe("updating how many Test Runs are kept", () => {
  beforeEach(() => {
    settings.findOne.mockResolvedValue({
      _id: "launches",
      keepDays: 7,
      keepTestRuns: 4,
    });
  });

  it.each([
    { next: 2, stored: 2, left: ["run-5", "run-6"] },
    {
      next: 4,
      stored: 4,
      left: ["run-1", "run-2", "run-3", "run-4", "run-5", "run-6"],
    },
    {
      next: 10,
      stored: 10,
      left: ["run-1", "run-2", "run-3", "run-4", "run-5", "run-6"],
    },
    {
      next: undefined,
      stored: 4,
      left: ["run-1", "run-2", "run-3", "run-4", "run-5", "run-6"],
    },
  ])(
    "stores $stored for $next and prunes only when lowered",
    async ({ next, stored, left }) => {
      const runs = seedTestRuns(6);
      const { updateLaunchSettings } = await service();

      const view = await updateLaunchSettings("admin-user", {
        keepDays: 7,
        keepTestRuns: next,
      });

      const [[, { $set }]] = settings.findOneAndUpdate.mock.calls;
      expect($set.keepTestRuns).toBe(next);
      expect([...runs.keys()]).toEqual(left);
      expect(view.keepTestRuns).toBe(stored);
    }
  );

  it("prunes for the count this write replaced, not one read earlier", async () => {
    const runs = seedTestRuns(6);
    // another admin raised the count to 6 after this page was opened
    settings.findOneAndUpdate.mockResolvedValue({
      _id: "launches",
      keepDays: 7,
      keepTestRuns: 6,
    });
    const { updateLaunchSettings } = await service();

    await updateLaunchSettings("admin-user", { keepDays: 7, keepTestRuns: 5 });

    expect([...runs.keys()]).toEqual([
      "run-2",
      "run-3",
      "run-4",
      "run-5",
      "run-6",
    ]);
  });

  it("deletes the older runs when the other processes can't be told", async () => {
    const runs = seedTestRuns(6);
    redis.publish.mockRejectedValueOnce(new Error("redis down"));
    const { updateLaunchSettings } = await service();

    const updating = updateLaunchSettings("admin-user", {
      keepDays: 7,
      keepTestRuns: 2,
    });

    await expect(updating).rejects.toThrow("redis down");
    expect([...runs.keys()]).toEqual(["run-5", "run-6"]);
  });

  it("saves the settings when the older runs can't be deleted", async () => {
    const runs = seedTestRuns(6);
    testRuns.deleteMany.mockRejectedValue(new Error("mongo down"));
    const { updateLaunchSettings } = await service();

    const view = await updateLaunchSettings("admin-user", {
      keepDays: 7,
      keepTestRuns: 2,
    });

    expect(settings.findOneAndUpdate).toHaveBeenCalledOnce();
    expect(view).toMatchObject({ keepTestRuns: 2, deletableTestRuns: 4 });
    expect(runs.size).toBe(6);
  });
});

describe("following the launch settings", () => {
  it("applies the stored days", async () => {
    settings.findOne.mockResolvedValue({ _id: "launches", keepDays: 2 });
    const { followLaunchSettings } = await service();
    const { launchExpired } = await keys();

    await followLaunchSettings();

    expect(launchExpired()).toBe(2 * DAY);
  });

  it("applies them again on a settings:changed message for launches", async () => {
    settings.findOne.mockResolvedValue({ _id: "launches", keepDays: 2 });
    const { followLaunchSettings } = await service();
    const { launchExpired } = await keys();
    await followLaunchSettings();
    settings.findOne.mockResolvedValue({ _id: "launches", keepDays: 5 });
    const [[, listener]] = subscriber.subscribe.mock.calls;

    listener("launches");
    await vi.waitFor(() => expect(launchExpired()).toBe(5 * DAY));
  });

  it("ignores a message for another section", async () => {
    settings.findOne.mockResolvedValue({ _id: "launches", keepDays: 2 });
    const { followLaunchSettings } = await service();
    const { launchExpired } = await keys();
    await followLaunchSettings();
    settings.findOne.mockResolvedValue({ _id: "launches", keepDays: 5 });
    const [[, listener]] = subscriber.subscribe.mock.calls;

    listener("auth");
    await Promise.resolve();

    expect(launchExpired()).toBe(2 * DAY);
  });

  it("applies them again every 30 seconds", async () => {
    settings.findOne.mockResolvedValue({ _id: "launches", keepDays: 2 });
    const { followLaunchSettings } = await service();
    const { launchExpired } = await keys();
    await followLaunchSettings();
    settings.findOne.mockResolvedValue({ _id: "launches", keepDays: 9 });

    await vi.advanceTimersByTimeAsync(30_000);

    expect(launchExpired()).toBe(9 * DAY);
  });

  it("keeps the applied days when a reload fails", async () => {
    settings.findOne.mockResolvedValue({ _id: "launches", keepDays: 2 });
    const { followLaunchSettings } = await service();
    const { launchExpired } = await keys();
    await followLaunchSettings();
    settings.findOne.mockRejectedValue(new Error("mongo down"));

    await vi.advanceTimersByTimeAsync(30_000);

    expect(launchExpired()).toBe(2 * DAY);
  });
});
