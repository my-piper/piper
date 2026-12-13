import "../../helpers/live-state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { settings, launches, users, redis, subscriber } = vi.hoisted(() => {
  const subscriber = {
    on: vi.fn(),
    connect: vi.fn(),
    subscribe: vi.fn(),
  };
  return {
    settings: { findOne: vi.fn(), insertOne: vi.fn(), replaceOne: vi.fn() },
    launches: { countDocuments: vi.fn() },
    users: { find: vi.fn() },
    redis: { publish: vi.fn(), duplicate: vi.fn(() => subscriber) },
    subscriber,
  };
});

vi.mock("app/mongo", () => ({ default: { settings, launches, users } }));
vi.mock("app/redis", () => ({ default: redis }));

const NOW = new Date("2026-11-30T12:00:00.000Z");
const DAY = 86_400;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date", "setInterval"] });
  vi.setSystemTime(NOW);
  settings.findOne.mockResolvedValue(null);
  settings.insertOne.mockResolvedValue({ acknowledged: true });
  settings.replaceOne.mockResolvedValue({ acknowledged: true });
  launches.countDocuments.mockResolvedValue(0);
  users.find.mockReturnValue({ toArray: async () => [] });
  redis.duplicate.mockReturnValue(subscriber);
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
    launches.countDocuments.mockResolvedValue(42);
    users.find.mockReturnValue({
      toArray: async () => [{ _id: "admin-user", name: "Ada" }],
    });
    const { describeLaunchSettings } = await service();

    const view = await describeLaunchSettings();

    const [[query]] = launches.countDocuments.mock.calls;
    expect(query.launchedAt.$lt).toEqual(new Date("2026-11-20T12:00:00.000Z"));
    expect(query.status.$in).toEqual(
      expect.arrayContaining(["done", "error", "interrupted"])
    );
    expect(view).toMatchObject({
      keepDays: 10,
      deletable: 42,
      updatedAt: NOW,
      updatedBy: { _id: "admin-user", name: "Ada" },
    });
  });

  it("counts for the given days while showing the stored ones", async () => {
    settings.findOne.mockResolvedValue({ _id: "launches", keepDays: 10 });
    const { describeLaunchSettings } = await service();

    const view = await describeLaunchSettings(2);

    const [[query]] = launches.countDocuments.mock.calls;
    expect(query.launchedAt.$lt).toEqual(new Date("2026-11-28T12:00:00.000Z"));
    expect(view.keepDays).toBe(10);
  });

  it("has no author before anyone changed the settings", async () => {
    const { describeLaunchSettings } = await service();

    const view = await describeLaunchSettings();

    expect(view.updatedBy).toBeUndefined();
  });
});

describe("updating the launch settings", () => {
  it("stores them, applies them here, tells every process and counts for them", async () => {
    settings.findOne.mockResolvedValue({ _id: "launches", keepDays: 7 });
    launches.countDocuments.mockResolvedValue(5);
    users.find.mockReturnValue({
      toArray: async () => [{ _id: "admin-user", name: "Ada" }],
    });
    const { updateLaunchSettings } = await service();
    const { launchExpired } = await keys();

    const view = await updateLaunchSettings("admin-user", { keepDays: 3 });

    expect(settings.replaceOne).toHaveBeenCalledWith(
      { _id: "launches" },
      {
        _id: "launches",
        keepDays: 3,
        updatedAt: NOW,
        updatedBy: "admin-user",
      },
      { upsert: true }
    );
    expect(launchExpired()).toBe(3 * DAY);
    expect(redis.publish).toHaveBeenCalledWith("settings:changed", "launches");
    const [[query]] = launches.countDocuments.mock.calls;
    expect(query.launchedAt.$lt).toEqual(new Date("2026-11-27T12:00:00.000Z"));
    expect(view).toMatchObject({
      keepDays: 3,
      deletable: 5,
      updatedAt: NOW,
      updatedBy: { _id: "admin-user", name: "Ada" },
    });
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
