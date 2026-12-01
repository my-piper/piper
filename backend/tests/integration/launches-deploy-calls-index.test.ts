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

describe("launches index for a Deploy's calls", () => {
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
    await apply(db, "000014_add_launches_deploy_index.up.json");
    await apply(db, "000016_add_launches_deploy_calls_index.up.json");
  });

  afterAll(async () => {
    await db
      .collection("launches")
      .drop()
      .catch(() => undefined);
    await client.close();
  });

  it("lists a Deploy's calls newest first without sorting in memory", async () => {
    const launches = db.collection<{ _id: string }>("launches");
    await launches.insertMany(
      Array.from({ length: 30 }, (_, i) => ({
        _id: `launch-${i}`,
        deploy: { prefix: "team", slug: "summary" },
        launchedBy: { _id: `user-${i % 3}` },
        launchedAt: new Date(Date.now() - i * 1000),
      }))
    );

    const explained = await launches
      .find({ "deploy.prefix": "team", "deploy.slug": "summary" })
      .sort({ launchedAt: -1 })
      .limit(20)
      .explain("queryPlanner");

    const winning = stages(
      explained.queryPlanner.winningPlan as Record<string, unknown>
    );
    expect(winning.map(({ stage }) => stage)).not.toContain("SORT");
    expect(winning.map(({ indexName }) => indexName)).toContain(
      "deploy_launched"
    );
  });

  it("drops the index on the way down", async () => {
    await apply(db, "000016_add_launches_deploy_calls_index.down.json");

    const names = (await db.collection("launches").indexes()).map(
      ({ name }) => name
    );
    expect(names).not.toContain("deploy_launched");
    expect(names).toContain("deploy_launcher_launched");
  });
});
