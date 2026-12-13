import clickhouse from "app/clickhouse";
import {
  RETAINED_TABLES,
  syncClickhouseRetention,
} from "packages/launches/clickhouse-retention";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const TABLES = Object.keys(RETAINED_TABLES);

// the detail tables with their 7-day TTL (migrations 000009–000011), reduced
// to the column the TTL reads
async function createTables() {
  for (const [table, expression] of Object.entries(RETAINED_TABLES)) {
    const column = expression.replace(/^toDateTime\((\w+)\)$/, "$1");
    const type = column === expression ? "DateTime" : "DateTime64(3)";
    await clickhouse.command({ query: `DROP TABLE IF EXISTS ${table}` });
    await clickhouse.command({
      query: `CREATE TABLE ${table} (${column} ${type})
        ENGINE = MergeTree ORDER BY ${column}
        TTL ${expression} + INTERVAL 7 DAY`,
    });
  }
}

async function ttlDays(): Promise<Record<string, string>> {
  const result = await clickhouse.query({
    query: `SELECT name, engine_full FROM system.tables
      WHERE database = currentDatabase() AND name IN {names:Array(String)}`,
    query_params: { names: TABLES },
    format: "JSONEachRow",
  });
  const rows = (await result.json()) as { name: string; engine_full: string }[];
  return Object.fromEntries(
    rows.map(({ name, engine_full }) => [
      name,
      / TTL (.*?)(?: SETTINGS|$)/.exec(engine_full)?.[1] ?? "",
    ])
  );
}

beforeEach(async () => {
  await createTables();
});

afterAll(async () => {
  for (const table of TABLES) {
    await clickhouse.command({ query: `DROP TABLE IF EXISTS ${table}` });
  }
});

describe("ClickHouse detail tables following the Launch retention", () => {
  it("gives each detail table the retention's TTL", async () => {
    const changed = await syncClickhouseRetention(30);

    expect(changed.sort()).toEqual([...TABLES].sort());
    const ttls = await ttlDays();
    for (const [table, expression] of Object.entries(RETAINED_TABLES)) {
      expect(ttls[table]).toBe(`${expression} + toIntervalDay(30)`);
    }
  });

  it("leaves tables alone that already keep the retention", async () => {
    const changed = await syncClickhouseRetention(7);

    expect(changed).toEqual([]);
  });

  it("skips detail tables that do not exist", async () => {
    await clickhouse.command({ query: "DROP TABLE node_runs" });

    const changed = await syncClickhouseRetention(3);

    expect(changed).not.toContain("node_runs");
    expect(changed).toHaveLength(TABLES.length - 1);
  });
});
