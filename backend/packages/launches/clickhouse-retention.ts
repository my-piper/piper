import clickhouse from "app/clickhouse";
import { createLogger } from "utils/logger";

const logger = createLogger("clickhouse-retention");

/**
 * The ClickHouse tables of Launches whose TTL follows the Launch retention
 * (ADR 0024), with the time each row expires from: the detail tables and,
 * since #906, the run metrics. Only the daily rollup (launch_runs_daily, 12
 * months for Grafana) keeps its own period.
 */
export const RETAINED_TABLES: Record<string, string> = {
  pipeline_messages: "createdAt",
  pipeline_errors: "occurredAt",
  node_runs: "toDateTime(startedAt)",
  pipeline_metrics_outputs: "filledAt",
  pipeline_metrics_finished: "finishedAt",
  launch_runs: "toDateTime(launchedAt)",
  node_executions: "toDateTime(startedAt)",
};

/** The days of each table's TTL, as ClickHouse normalises `INTERVAL N DAY`. */
async function currentDays(): Promise<Map<string, number | null>> {
  const result = await clickhouse.query({
    query: `SELECT name, engine_full FROM system.tables
      WHERE database = currentDatabase() AND name IN {names:Array(String)}`,
    query_params: { names: Object.keys(RETAINED_TABLES) },
    format: "JSONEachRow",
  });
  const rows = (await result.json()) as { name: string; engine_full: string }[];
  return new Map(
    rows.map(({ name, engine_full }) => {
      const days = / TTL .*toIntervalDay\((\d+)\)/.exec(engine_full);
      return [name, days ? Number(days[1]) : null];
    })
  );
}

/**
 * Gives each detail table that exists a TTL of `keepDays` where it has
 * another, and answers the tables it changed.
 */
export async function syncClickhouseRetention(
  keepDays: number
): Promise<string[]> {
  const changed: string[] = [];
  for (const [table, days] of await currentDays()) {
    if (days === keepDays) {
      continue;
    }
    await clickhouse.command({
      query: `ALTER TABLE ${table} MODIFY TTL ${RETAINED_TABLES[table]} + INTERVAL ${keepDays} DAY`,
    });
    logger.info(`TTL of ${table}: ${days ?? "none"} → ${keepDays} days`);
    changed.push(table);
  }
  return changed;
}
