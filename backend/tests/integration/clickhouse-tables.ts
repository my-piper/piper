import clickhouse from "core-kit/packages/clickhouse";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS = join(__dirname, "../../../migrations/clickhouse");

function statements(migration: string): string[] {
  return readFileSync(join(MIGRATIONS, migration), "utf8")
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
}

// each table as its migrations leave it, without the Kafka consumers and views
const TABLES = {
  launch_runs: "000008_launch_runs.up.sql",
  node_executions: "000014_node_executions.up.sql",
};

const ORIGIN = "000016_launch_origin.up.sql";

export type StatsTable = keyof typeof TABLES;

/** Creates the stats tables anew, with the origin columns of Child Launches. */
export async function createStatsTables() {
  await dropStatsTables();
  for (const [name, migration] of Object.entries(TABLES)) {
    await clickhouse.command({ query: statements(migration)[0] });
    for (const alter of statements(ORIGIN).filter((statement) =>
      statement.replace(/^(--.*\n)*/, "").startsWith(`ALTER TABLE ${name}\n`)
    )) {
      await clickhouse.command({ query: alter });
    }
  }
}

export async function dropStatsTables() {
  for (const name of Object.keys(TABLES)) {
    await clickhouse.command({ query: `DROP TABLE IF EXISTS ${name}` });
  }
}
