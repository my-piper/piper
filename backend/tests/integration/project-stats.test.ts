import clickhouse from "app/clickhouse";
import { LaunchRunStatus } from "models/launch-run";
import {
  getProjectStats,
  getProjectsRunsSummary,
} from "packages/projects/stats";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createStatsTables, dropStatsTables } from "./clickhouse-tables";

type Run = {
  status: LaunchRunStatus;
  durationMs: number;
  queuedMs?: number;
  // days before now
  ago?: number;
  // hours before now, added to the days
  hoursAgo?: number;
  project?: string;
};

async function insert(runs: Run[]) {
  const now = Date.now();
  await clickhouse.insert({
    table: "launch_runs",
    format: "JSONEachRow",
    values: runs.map(
      ({ ago, hoursAgo, project, queuedMs, durationMs, status }, i) => {
        const launchedAt =
          now -
          (ago ?? 0) * 86_400_000 -
          (hoursAgo ?? 0) * 3_600_000 -
          (queuedMs ?? 0) -
          durationMs -
          1000;
        return {
          launchedAt: new Date(launchedAt).toISOString(),
          startedAt: new Date(launchedAt + (queuedMs ?? 0)).toISOString(),
          finishedAt: new Date(
            launchedAt + (queuedMs ?? 0) + durationMs
          ).toISOString(),
          launch: `launch-${i}`,
          project: project ?? "project-a",
          pipeline: "pipeline",
          launchedBy: "user",
          scope: "scope",
          status,
          queuedMs: queuedMs ?? 0,
          durationMs,
        };
      }
    ),
    clickhouse_settings: { date_time_input_format: "best_effort" },
  });
}

describe("project runs stats", () => {
  beforeEach(async () => {
    await createStatsTables();
  });

  afterAll(async () => {
    await dropStatsTables();
    await clickhouse.close();
  });

  it("summarizes the project's runs from launch_runs", async () => {
    await insert([
      { status: "done", durationMs: 1000, queuedMs: 100 },
      { status: "done", durationMs: 3000, queuedMs: 300 },
      { status: "error", durationMs: 2000, queuedMs: 200 },
      { status: "interrupted", durationMs: 6000, queuedMs: 400 },
    ]);

    const stats = await getProjectStats("project-a", "30d");

    expect(stats).toMatchObject({
      period: "30d",
      runs: 4,
      succeeded: 2,
      failed: 1,
      interrupted: 1,
      successRate: 0.5,
      avgDurationMs: 2000,
      maxDurationMs: 3000,
      avgQueuedMs: 250,
    });
    expect(stats.p50DurationMs).toBeGreaterThan(0);
    expect(stats.p95DurationMs).toBeGreaterThanOrEqual(stats.p50DurationMs);
    expect(stats.lastRunAt).toBeInstanceOf(Date);
  });

  it("counts the wait of a run that never started, not its duration", async () => {
    await insert([
      { status: "done", durationMs: 1000, queuedMs: 100 },
      { status: "error", durationMs: 0, queuedMs: 5000 },
      { status: "interrupted", durationMs: 0, queuedMs: 3000 },
    ]);

    const stats = await getProjectStats("project-a", "30d");
    const [summary] = await getProjectsRunsSummary(["project-a"], "30d");

    expect(stats).toMatchObject({
      runs: 3,
      avgDurationMs: 1000,
      p50DurationMs: 1000,
      p95DurationMs: 1000,
      maxDurationMs: 1000,
      avgQueuedMs: 2700,
    });
    expect(stats.daily).toEqual([
      expect.objectContaining({ avgDurationMs: 1000 }),
    ]);
    expect(summary).toMatchObject({
      runs: 3,
      avgDurationMs: 1000,
      p95DurationMs: 1000,
    });
  });

  it("splits runs per day, oldest first", async () => {
    await insert([
      { status: "done", durationMs: 1000, ago: 2 },
      { status: "error", durationMs: 3000, ago: 2 },
      { status: "done", durationMs: 500 },
    ]);

    const { daily } = await getProjectStats("project-a", "7d");

    expect(daily).toEqual([
      expect.objectContaining({
        succeeded: 1,
        failed: 1,
        interrupted: 0,
        avgDurationMs: 2000,
      }),
      expect.objectContaining({ succeeded: 1, failed: 0, avgDurationMs: 500 }),
    ]);
    expect(daily[0].day < daily[1].day).toBe(true);
  });

  it("keeps to the period and the project, beyond the old 7 days", async () => {
    await insert([
      { status: "done", durationMs: 10, ago: 5 },
      { status: "done", durationMs: 10, ago: 20 },
      { status: "done", durationMs: 10, ago: 60 },
      { status: "done", durationMs: 10, project: "project-b" },
    ]);

    const week = await getProjectStats("project-a", "7d");
    const month = await getProjectStats("project-a", "30d");
    const quarter = await getProjectStats("project-a", "90d");

    expect([week.runs, month.runs, quarter.runs]).toEqual([1, 2, 3]);
  });

  it("covers the last 24 hour slots, split per hour", async () => {
    await insert([
      { status: "done", durationMs: 1000 },
      { status: "error", durationMs: 3000, hoursAgo: 5 },
      { status: "done", durationMs: 1000, hoursAgo: 5 },
      { status: "done", durationMs: 10, hoursAgo: 30 },
    ]);

    const stats = await getProjectStats("project-a", "24h");

    expect(stats).toMatchObject({ period: "24h", runs: 3, daily: [] });
    expect(stats.hourly).toEqual([
      expect.objectContaining({
        succeeded: 1,
        failed: 1,
        avgDurationMs: 2000,
      }),
      expect.objectContaining({ succeeded: 1, failed: 0, avgDurationMs: 1000 }),
    ]);
    const [earlier, later] = stats.hourly.map(({ hour }) => hour.getTime());
    expect(earlier % 3_600_000).toBe(0);
    expect(later - earlier).toBeGreaterThanOrEqual(4 * 3_600_000);
  });

  it("covers today and the 2 days before for 3 days", async () => {
    await insert([
      { status: "done", durationMs: 10 },
      { status: "done", durationMs: 10, ago: 2 },
      { status: "done", durationMs: 10, ago: 3 },
    ]);

    const stats = await getProjectStats("project-a", "3d");

    expect(stats.runs).toBe(2);
    expect(stats.daily).toHaveLength(2);
    expect(stats.hourly).toEqual([]);
  });

  it("summarizes several projects at once", async () => {
    await insert([
      { status: "done", durationMs: 1000 },
      { status: "error", durationMs: 3000 },
      { status: "done", durationMs: 500, project: "project-b" },
      { status: "done", durationMs: 500, project: "project-c" },
    ]);

    const summaries = await getProjectsRunsSummary(
      ["project-a", "project-b"],
      "30d"
    );

    expect(
      summaries.sort((a, b) => a.project.localeCompare(b.project))
    ).toEqual([
      expect.objectContaining({
        project: "project-a",
        runs: 2,
        succeeded: 1,
        failed: 1,
        avgDurationMs: 2000,
      }),
      expect.objectContaining({
        project: "project-b",
        runs: 1,
        p95DurationMs: 500,
      }),
    ]);
  });
});
