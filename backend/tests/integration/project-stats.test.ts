import clickhouse from "core-kit/packages/clickhouse";
import { LaunchRunStatus } from "models/launch-run";
import {
  getProjectStats,
  getProjectsRunsSummary,
} from "packages/projects/stats";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const MIGRATIONS = join(__dirname, "../../../migrations/clickhouse");

// the table from a migration, without its Kafka consumer and view
function table(migration: string): string {
  const [statement] = readFileSync(join(MIGRATIONS, migration), "utf8").split(
    ";"
  );
  return statement;
}

type Run = {
  status: LaunchRunStatus;
  durationMs: number;
  queuedMs?: number;
  // days before now
  ago?: number;
  project?: string;
};

async function insert(runs: Run[]) {
  const now = Date.now();
  await clickhouse.insert({
    table: "launch_runs",
    format: "JSONEachRow",
    values: runs.map(({ ago, project, queuedMs, durationMs, status }, i) => {
      const launchedAt = now - (ago ?? 0) * 86_400_000 - durationMs - 1000;
      return {
        launchedAt: new Date(launchedAt).toISOString(),
        startedAt: new Date(launchedAt + (queuedMs ?? 0)).toISOString(),
        finishedAt: new Date(launchedAt + durationMs).toISOString(),
        launch: `launch-${i}`,
        project: project ?? "project-a",
        pipeline: "pipeline",
        launchedBy: "user",
        scope: "scope",
        status,
        queuedMs: queuedMs ?? 0,
        durationMs,
      };
    }),
    clickhouse_settings: { date_time_input_format: "best_effort" },
  });
}

async function dropTables() {
  await clickhouse.command({ query: "DROP TABLE IF EXISTS launch_runs" });
  await clickhouse.command({ query: "DROP TABLE IF EXISTS node_executions" });
}

describe("project runs stats", () => {
  beforeEach(async () => {
    await dropTables();
    await clickhouse.command({ query: table("000008_launch_runs.up.sql") });
    await clickhouse.command({
      query: table("000014_node_executions.up.sql"),
    });
  });

  afterAll(async () => {
    await dropTables();
    await clickhouse.close();
  });

  it("summarizes the project's runs from launch_runs", async () => {
    await insert([
      { status: "done", durationMs: 1000, queuedMs: 100 },
      { status: "done", durationMs: 3000, queuedMs: 300 },
      { status: "error", durationMs: 2000, queuedMs: 200 },
      { status: "interrupted", durationMs: 6000, queuedMs: 400 },
    ]);

    const stats = await getProjectStats("project-a", 30);

    expect(stats).toMatchObject({
      days: 30,
      runs: 4,
      succeeded: 2,
      failed: 1,
      interrupted: 1,
      successRate: 0.5,
      avgDurationMs: 3000,
      maxDurationMs: 6000,
      avgQueuedMs: 250,
    });
    expect(stats.p50DurationMs).toBeGreaterThan(0);
    expect(stats.p95DurationMs).toBeGreaterThanOrEqual(stats.p50DurationMs);
    expect(stats.lastRunAt).toBeInstanceOf(Date);
  });

  it("splits runs per day, oldest first", async () => {
    await insert([
      { status: "done", durationMs: 1000, ago: 2 },
      { status: "error", durationMs: 3000, ago: 2 },
      { status: "done", durationMs: 500 },
    ]);

    const { daily } = await getProjectStats("project-a", 7);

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

    const week = await getProjectStats("project-a", 7);
    const month = await getProjectStats("project-a", 30);
    const quarter = await getProjectStats("project-a", 90);

    expect([week.runs, month.runs, quarter.runs]).toEqual([1, 2, 3]);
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
      30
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
      expect.objectContaining({ project: "project-b", runs: 1 }),
    ]);
  });
});
