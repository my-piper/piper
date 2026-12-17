import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  clearLaunches: vi.fn(),
  syncSnapshotRetention: vi.fn(),
  syncClickhouseRetention: vi.fn(),
  loadLaunchSettings: vi.fn(),
}));

vi.mock("packages/launches/pipeline-snapshots", () => ({
  syncSnapshotRetention: doubles.syncSnapshotRetention,
}));
vi.mock("packages/launches/clear-launches", () => ({
  clearLaunches: doubles.clearLaunches,
}));
vi.mock("packages/launches/clickhouse-retention", () => ({
  syncClickhouseRetention: doubles.syncClickhouseRetention,
}));
vi.mock("packages/settings/launch-settings", () => ({
  loadLaunchSettings: doubles.loadLaunchSettings,
}));

const { cleanLaunches } = await import("periodic/clear-launches");

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-03-10T12:00:00.000Z") });
  doubles.loadLaunchSettings.mockResolvedValue({ keepDays: 7 });
  doubles.clearLaunches.mockResolvedValue(3);
  doubles.syncSnapshotRetention.mockResolvedValue(null);
  doubles.syncClickhouseRetention.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the Launch retention cleanup", () => {
  it("deletes the Launches past the retention and syncs the snapshot and ClickHouse TTLs", async () => {
    await cleanLaunches();

    expect(doubles.clearLaunches).toHaveBeenCalledExactlyOnceWith(
      new Date("2026-03-03T12:00:00.000Z")
    );
    expect(doubles.syncSnapshotRetention).toHaveBeenCalledExactlyOnceWith(7);
    expect(doubles.syncClickhouseRetention).toHaveBeenCalledWith(7);
  });
});
