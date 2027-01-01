import { MONGO_DB, MONGO_URL } from "consts/core";
import { Db, MongoClient } from "mongodb";
import { beforeCursor } from "packages/launches/history/mongo-filters";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ulid } from "ulid";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const MIGRATIONS = join(__dirname, "../../../migrations/mongo");

// the launches indexes before #938, then its migration
const UP = [
  "000014_add_launches_deploy_index.up.json",
  "000016_add_launches_deploy_calls_index.up.json",
  "000023_add_launches_status_index.up.json",
  "000024_add_launches_project_index.up.json",
  "000033_add_launches_read_indexes.up.json",
];

const ADDED = [
  "parent_launched",
  "launched",
  "launcher_launched",
  "project_creator_launched",
  "unarchived_status_launched",
];

async function apply(db: Db, name: string) {
  const commands = JSON.parse(readFileSync(join(MIGRATIONS, name), "utf8"));
  for (const command of commands) {
    await db.command(command);
  }
}

// the stages of a query plan, depth first
function stages(plan: Record<string, unknown>): Record<string, unknown>[] {
  const inputs = [
    plan["inputStage"],
    ...((plan["inputStages"] as unknown[]) ?? []),
  ].filter(Boolean) as Record<string, unknown>[];
  return [plan, ...inputs.flatMap(stages)];
}

type Explained = {
  queryPlanner: { winningPlan: Record<string, unknown> };
  executionStats: { nReturned: number; totalDocsExamined: number };
};

function winning({ queryPlanner }: Explained) {
  const all = stages(queryPlanner.winningPlan);
  return {
    stages: all.map(({ stage }) => stage),
    indexes: all.map(({ indexName }) => indexName).filter(Boolean),
  };
}

describe("launches indexes for the reads that scanned the collection (#938)", () => {
  const client = new MongoClient(MONGO_URL);
  let db: Db;

  beforeAll(async () => {
    await client.connect();
    db = client.db(MONGO_DB);
  });

  beforeEach(async () => {
    await db
      .collection("launches")
      .drop()
      .catch(() => undefined);
    await db.createCollection("launches");
    for (const name of UP) {
      await apply(db, name);
    }
    // a top-level Launch every 4th, its 3 children after it; few unarchived;
    // each cursor a ULID of its launch time, as launching.ts makes it
    const now = Date.now();
    await db.collection<{ _id: string }>("launches").insertMany(
      Array.from({ length: 400 }, (_, i) => ({
        _id: `launch-${i}`,
        parent: i % 4 ? `launch-${i - (i % 4)}` : null,
        status: i % 2 ? "done" : "error",
        launchedAt: new Date(now - i * 1000),
        launchedBy: { _id: `user-${i % 5}` },
        project: {
          _id: `project-${i % 7}`,
          createdBy: { _id: `user-${i % 3}` },
        },
        cursor: ulid(now - i * 1000),
        ...(i % 50 !== 3 && { archived: { at: new Date() } }),
      }))
    );
  });

  afterAll(async () => {
    await db
      .collection("launches")
      .drop()
      .catch(() => undefined);
    await client.close();
  });

  function launches() {
    return db.collection<{ _id: string }>("launches");
  }

  async function page(filter: object) {
    return winning(await explainPage(filter));
  }

  async function explainPage(filter: object) {
    return (await launches()
      .find(filter)
      .sort({ launchedAt: -1 })
      .limit(20)
      .explain("executionStats")) as unknown as Explained;
  }

  async function cursorOf(_id: string) {
    const launch = await launches().findOne<{ cursor: string }>({ _id });
    return launch.cursor;
  }

  it("finds the children of an interrupted Launch by index", async () => {
    const explained = (await db.command({
      explain: {
        distinct: "launches",
        key: "_id",
        query: { parent: "launch-40" },
      },
      verbosity: "executionStats",
    })) as unknown as Explained;

    const plan = winning(explained);

    expect(plan.indexes).toContain("parent_launched");
    expect(explained.executionStats.totalDocsExamined).toBe(3);
  });

  it.each([
    ["top-level", { parent: null }],
    ["any", {}],
    ["children of a Launch", { parent: "launch-40" }],
  ])(
    "lists an admin's %s Launches newest first without sorting in memory",
    async (_, filter) => {
      const plan = await page(filter);

      expect(plan.stages).not.toContain("COLLSCAN");
      expect(plan.stages).not.toContain("SORT");
    }
  );

  it.each([
    ["top-level", { parent: null }, 200, 20],
    ["any", {}, 300, 20],
  ])(
    "reads a deep page of %s Launches from the cursor on, not every newer one (#939)",
    async (_, filter, after, examined) => {
      const cursor = await cursorOf(`launch-${after}`);

      const explained = await explainPage({
        ...filter,
        ...beforeCursor(cursor),
      });

      const plan = winning(explained);
      expect(plan.stages).not.toContain("SORT");
      expect(explained.executionStats.nReturned).toBe(20);
      expect(explained.executionStats.totalDocsExamined).toBeLessThanOrEqual(
        examined + 1
      );
    }
  );

  it("lists a user's Launches without a collection scan", async () => {
    const plan = await page({
      $or: [
        { "launchedBy._id": "user-1" },
        { "project.createdBy._id": "user-1" },
        { "project._id": { $in: ["project-2"] } },
      ],
      parent: null,
    });

    expect(plan.stages).not.toContain("COLLSCAN");
  });

  it("finds ended Launches without an archive reading only those", async () => {
    const explained = (await launches()
      .find({
        status: { $in: ["done", "error"] },
        launchedAt: { $gte: new Date(Date.now() - 86_400_000) },
        archived: null,
      })
      .sort({ launchedAt: -1 })
      .explain("executionStats")) as unknown as Explained;

    const plan = winning(explained);

    expect(plan.indexes).toContain("unarchived_status_launched");
    expect(explained.executionStats.nReturned).toBe(8);
    expect(explained.executionStats.totalDocsExamined).toBe(8);
  });

  it("drops the indexes on the way down", async () => {
    await apply(db, "000033_add_launches_read_indexes.down.json");

    const names = (await launches().indexes()).map(({ name }) => name);
    for (const name of ADDED) {
      expect(names).not.toContain(name);
    }
    expect(names).toEqual(
      expect.arrayContaining(["status_launched", "project_launched"])
    );
  });
});
