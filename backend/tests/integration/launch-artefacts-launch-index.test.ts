import { MONGO_DB, MONGO_URL } from "consts/core";
import { Db, MongoClient } from "mongodb";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const MIGRATIONS = join(__dirname, "../../../migrations/mongo");
const UP = "000027_add_launch_artefacts_launch_index.up.json";
const DOWN = "000027_add_launch_artefacts_launch_index.down.json";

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

describe("launchArtefacts index by Launch", () => {
  const client = new MongoClient(MONGO_URL);
  let db: Db;

  beforeAll(async () => {
    await client.connect();
    db = client.db(MONGO_DB);
  });

  beforeEach(async () => {
    await db
      .collection("launchArtefacts")
      .drop()
      .catch(() => undefined);
    await db.createCollection("launchArtefacts");
    await apply(db, UP);
    await db.collection<{ _id: string }>("launchArtefacts").insertMany(
      Array.from({ length: 30 }, (_, i) => ({
        _id: `artefact-${i}`,
        launch: `launch-${i % 3}`,
        cursor: String(1000 + i),
        filledAt: new Date(Date.now() - i * 1000),
      }))
    );
  });

  afterAll(async () => {
    await db
      .collection("launchArtefacts")
      .drop()
      .catch(() => undefined);
    await client.close();
  });

  it("deletes a Launch's artefacts through the index", async () => {
    const explained = await db.command({
      explain: {
        delete: "launchArtefacts",
        deletes: [{ q: { launch: "launch-1" }, limit: 0 }],
      },
      verbosity: "queryPlanner",
    });

    const winning = stages(explained["queryPlanner"].winningPlan);
    expect(winning.map(({ stage }) => stage)).not.toContain("COLLSCAN");
    expect(winning.map(({ indexName }) => indexName)).toContain(
      "launch_cursor"
    );
  });

  it("pages a Launch's artefacts newest first without sorting in memory", async () => {
    const explained = await db
      .collection("launchArtefacts")
      .find({ launch: "launch-1" })
      .sort({ cursor: -1 })
      .limit(20)
      .explain("queryPlanner");

    const winning = stages(
      explained.queryPlanner.winningPlan as Record<string, unknown>
    );
    expect(winning.map(({ stage }) => stage)).not.toContain("SORT");
    expect(winning.map(({ indexName }) => indexName)).toContain(
      "launch_cursor"
    );
  });

  it("drops the index on the way down", async () => {
    await apply(db, DOWN);

    const names = (await db.collection("launchArtefacts").indexes()).map(
      ({ name }) => name
    );
    expect(names).not.toContain("launch_cursor");
  });
});
