import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  clickhouse: { query: vi.fn() },
  launches: { find: vi.fn(), bulkWrite: vi.fn() },
  launchesCursor: { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() },
}));

vi.mock("app/clickhouse", () => ({ default: doubles.clickhouse }));
vi.mock("app/mongo", () => ({ default: { launches: doubles.launches } }));

const { backfillLaunchStatuses } = await import(
  "packages/launches/backfill-statuses"
);

function ids(from: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    _id: `launch-${String(from + i).padStart(4, "0")}`,
  }));
}

// the launch_runs rows ClickHouse answers for the next query
function runs(rows: { launch: string; status: string }[]) {
  doubles.clickhouse.query.mockResolvedValueOnce({ json: async () => rows });
}

beforeEach(() => {
  doubles.clickhouse.query.mockResolvedValue({ json: async () => [] });
  doubles.launches.find.mockReturnValue(doubles.launchesCursor);
  doubles.launches.bulkWrite.mockResolvedValue({});
  doubles.launchesCursor.sort.mockReturnValue(doubles.launchesCursor);
  doubles.launchesCursor.limit.mockReturnValue(doubles.launchesCursor);
  doubles.launchesCursor.toArray.mockResolvedValue([]);
});

describe("backfilling Launch statuses", () => {
  it("does nothing when every Launch has a status", async () => {
    const result = await backfillLaunchStatuses();

    expect(result).toEqual({ filled: 0, left: 0 });
    expect(doubles.clickhouse.query).not.toHaveBeenCalled();
    expect(doubles.launches.bulkWrite).not.toHaveBeenCalled();
  });

  it("fills the statuses ClickHouse knows and counts the rest as left", async () => {
    doubles.launchesCursor.toArray.mockResolvedValueOnce(ids(1, 3));
    runs([
      { launch: "launch-0001", status: "done" },
      { launch: "launch-0003", status: "error" },
    ]);

    const result = await backfillLaunchStatuses();

    expect(result).toEqual({ filled: 2, left: 1 });
    expect(doubles.launches.bulkWrite).toHaveBeenCalledExactlyOnceWith([
      {
        updateOne: {
          filter: { _id: "launch-0001", status: { $exists: false } },
          update: { $set: { status: "done" } },
        },
      },
      {
        updateOne: {
          filter: { _id: "launch-0003", status: { $exists: false } },
          update: { $set: { status: "error" } },
        },
      },
    ]);
  });

  it("counts the same but writes nothing in a dry run", async () => {
    doubles.launchesCursor.toArray.mockResolvedValueOnce(ids(1, 3));
    runs([{ launch: "launch-0002", status: "interrupted" }]);

    const result = await backfillLaunchStatuses({ dryRun: true });

    expect(result).toEqual({ filled: 1, left: 2 });
    expect(doubles.launches.bulkWrite).not.toHaveBeenCalled();
  });

  it("writes nothing for a batch without any recorded status", async () => {
    doubles.launchesCursor.toArray.mockResolvedValueOnce(ids(1, 2));

    const result = await backfillLaunchStatuses();

    expect(result).toEqual({ filled: 0, left: 2 });
    expect(doubles.launches.bulkWrite).not.toHaveBeenCalled();
  });

  it("goes through batches of 500 by _id, never reading a Launch twice", async () => {
    doubles.launchesCursor.toArray
      .mockResolvedValueOnce(ids(1, 500))
      .mockResolvedValueOnce(ids(501, 2));
    runs([{ launch: "launch-0001", status: "done" }]);
    runs([{ launch: "launch-0502", status: "done" }]);

    const result = await backfillLaunchStatuses();

    expect(result).toEqual({ filled: 2, left: 500 });
    expect(doubles.launches.find.mock.calls.map(([filter]) => filter)).toEqual([
      { status: { $exists: false } },
      { status: { $exists: false }, _id: { $gt: "launch-0500" } },
      { status: { $exists: false }, _id: { $gt: "launch-0502" } },
    ]);
    expect(doubles.launchesCursor.sort).toHaveBeenCalledWith({ _id: 1 });
    expect(doubles.launchesCursor.limit).toHaveBeenCalledWith(500);
    expect(doubles.launches.bulkWrite).toHaveBeenCalledTimes(2);
  });
});
