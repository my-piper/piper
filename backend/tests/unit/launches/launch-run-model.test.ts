import { toInstance, toPlain } from "core-kit/packages/transform";
import { LaunchRun } from "models/launch-run";
import { beforeEach, describe, expect, it, vi } from "vitest";

const FINISHED_AT = new Date(Date.UTC(2026, 10, 30, 13, 43, 34, 500));

beforeEach(() => {
  // A process outside UTC, where a local-time reading would shift the dates.
  vi.stubEnv("TZ", "Europe/Berlin");
});

describe("LaunchRun dates", () => {
  it("reads a ClickHouse date as UTC", () => {
    const row = { finishedAt: "2026-11-30 13:43:34.500" };

    const run = toInstance(row, LaunchRun);

    expect(run.finishedAt.getTime()).toBe(FINISHED_AT.getTime());
  });

  it("writes the ClickHouse form in UTC for the Kafka stream", () => {
    const run = new LaunchRun({ finishedAt: FINISHED_AT });

    const plain = toPlain(run) as { finishedAt: string };

    expect(plain.finishedAt).toBe("2026-11-30 13:43:34.500");
  });

  it("keeps the instant through a write and a read", () => {
    const run = new LaunchRun({ finishedAt: FINISHED_AT });

    const read = toInstance(toPlain(run), LaunchRun);

    expect(read.finishedAt.getTime()).toBe(FINISHED_AT.getTime());
  });
});
