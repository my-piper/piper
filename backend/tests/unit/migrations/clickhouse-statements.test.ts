import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATIONS = join(__dirname, "../../../../migrations/clickhouse");

// `migrate` runs with x-multi-statement, which splits a file on every ";"
// (comments included) and sends each part as one query
function statements(file: string): string[] {
  return readFileSync(join(MIGRATIONS, file), "utf8")
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
}

function onlyComments(statement: string): boolean {
  return statement
    .split("\n")
    .map((line) => line.trim())
    .every((line) => line === "" || line.startsWith("--"));
}

describe("ClickHouse migrations", () => {
  const files = readdirSync(MIGRATIONS).filter((file) => file.endsWith(".sql"));

  it.each(files)("%s has no statement made only of comments", (file) => {
    const parts = statements(file);

    const empty = parts.filter(onlyComments);

    expect(empty).toEqual([]);
  });
});
