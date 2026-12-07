import { MONGO_DB, MONGO_URL } from "consts/core";
import { Db, MongoClient } from "mongodb";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const MIGRATIONS = join(__dirname, "../../../migrations/mongo");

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

describe("launches index for a Project's launches", () => {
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
    await apply(db, "000023_add_launches_status_index.up.json");
    await apply(db, "000024_add_launches_project_index.up.json");
  });

  afterAll(async () => {
    await db
      .collection("launches")
      .drop()
      .catch(() => undefined);
    await client.close();
  });

  // the stages of the winning plan of a Project's page of launches
  async function planOf(filter: object) {
    const launches = db.collection<{ _id: string }>("launches");
    await launches.insertMany(
      Array.from({ length: 30 }, (_, i) => ({
        _id: `launch-${i}`,
        project: { _id: `project-${i % 3}` },
        parent: i % 2 ? `parent-${i}` : null,
        launchedAt: new Date(Date.now() - i * 1000),
      }))
    );

    const explained = await launches
      .find({ "project._id": "project-1", ...filter })
      .sort({ launchedAt: -1 })
      .limit(20)
      .explain("queryPlanner");

    return stages(
      explained.queryPlanner.winningPlan as Record<string, unknown>
    );
  }

  it.each([
    ["all", {}],
    ["direct", { parent: null }],
    ["called", { parent: { $ne: null } }],
  ])(
    "lists a Project's %s launches newest first without sorting in memory",
    async (_, filter) => {
      const winning = await planOf(filter);

      expect(winning.map(({ stage }) => stage)).not.toContain("SORT");
      expect(winning.map(({ indexName }) => indexName)).toContain(
        "project_launched"
      );
    }
  );

  it("drops the index on the way down", async () => {
    await apply(db, "000024_add_launches_project_index.down.json");

    const names = (await db.collection("launches").indexes()).map(
      ({ name }) => name
    );
    expect(names).not.toContain("project_launched");
    expect(names).toContain("status_launched");
  });
});
