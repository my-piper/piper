import clickhouse from "app/clickhouse";
import { User, UserRole } from "models/user";
import { listMessages } from "packages/messages/list-messages";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const MIGRATION = join(
  __dirname,
  "../../../migrations/clickhouse/000005_pipeline_messages.up.sql"
);
const ADMIN = new User({ _id: "admin", roles: [UserRole.admin] });

// the table as its migration creates it, without the Kafka consumer and view
async function createTable() {
  await clickhouse.command({ query: "DROP TABLE IF EXISTS pipeline_messages" });
  const [table] = readFileSync(MIGRATION, "utf8").split(";");
  await clickhouse.command({ query: table.replace(/^--.*\n/gm, "") });
}

type Row = {
  createdAt: string;
  project: string;
  launch: string;
  node: string;
  type: string;
  message: string;
};

function rows(createdAt: string, count: number, launch = "launch0001"): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    createdAt,
    project: "project-a",
    launch,
    // nodes out of order, so the order within a second is the query's
    node: `node_${(count - i) % 4}`,
    type: "info",
    message: `${createdAt} #${i}`,
  }));
}

// ASCII strings, compared as ClickHouse compares String
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Every page of the launch's messages, one after another. */
async function readAllPages(limit: number) {
  const pages: string[][] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await listMessages(ADMIN, {
      launch: "launch0001",
      cursor,
      limit,
    });
    pages.push(page.map(({ message }) => message));
    if (page.length < limit) {
      return pages;
    }
    cursor = page.at(-1).cursor;
  }
}

beforeEach(async () => {
  await createTable();
});

afterAll(async () => {
  await clickhouse.command({ query: "DROP TABLE IF EXISTS pipeline_messages" });
});

describe("pipeline messages paging", () => {
  it("pages through many messages of one second without skipping or repeating one", async () => {
    const inserted = [
      ...rows("2026-11-27 10:01:46", 7),
      ...rows("2026-11-27 10:01:45", 3),
      ...rows("2026-11-27 10:01:46", 2, "launch0002"),
      ...rows("2026-11-27 10:01:44", 2),
    ];
    await clickhouse.insert({
      table: "pipeline_messages",
      format: "JSONEachRow",
      values: inserted,
    });
    // createdAt desc, then launch, node, type and message by their bytes
    const ordered = inserted
      .filter(({ launch }) => launch === "launch0001")
      .sort(
        (a, b) =>
          compare(b.createdAt, a.createdAt) ||
          compare(a.launch, b.launch) ||
          compare(a.node, b.node) ||
          compare(a.type, b.type) ||
          compare(a.message, b.message)
      )
      .map(({ message }) => message);

    const pages = await readAllPages(3);

    expect(pages.map((page) => page.length)).toEqual([3, 3, 3, 3, 0]);
    expect(pages.flat()).toEqual(ordered);
  });

  it("pages identical messages of one second, each once", async () => {
    const same = rows("2026-11-27 10:01:46", 1)[0];
    await clickhouse.insert({
      table: "pipeline_messages",
      format: "JSONEachRow",
      values: [same, same, same, same, same],
    });

    const pages = await readAllPages(2);

    expect(pages.map((page) => page.length)).toEqual([2, 2, 1]);
  });
});
