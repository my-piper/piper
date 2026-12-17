import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  pipelineSnapshots: { deleteMany: vi.fn() },
  clearLaunches: vi.fn(),
  syncClickhouseRetention: vi.fn(),
  loadLaunchSettings: vi.fn(),
}));

vi.mock("app/mongo", () => ({
  default: { pipelineSnapshots: doubles.pipelineSnapshots },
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
  doubles.pipelineSnapshots.deleteMany.mockResolvedValue({ deletedCount: 2 });
  doubles.syncClickhouseRetention.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the Launch retention cleanup", () => {
  it("deletes the Launches past the retention, then the snapshots unused a day longer", async () => {
    await cleanLaunches();

    expect(doubles.clearLaunches).toHaveBeenCalledExactlyOnceWith(
      new Date("2026-03-03T12:00:00.000Z")
    );
    expect(
      doubles.pipelineSnapshots.deleteMany
    ).toHaveBeenCalledExactlyOnceWith({
      usedAt: { $lt: new Date("2026-03-02T12:00:00.000Z") },
    });
    expect(doubles.clearLaunches.mock.invocationCallOrder[0]).toBeLessThan(
      doubles.pipelineSnapshots.deleteMany.mock.invocationCallOrder[0]
    );
    expect(doubles.syncClickhouseRetention).toHaveBeenCalledWith(7);
  });
});
