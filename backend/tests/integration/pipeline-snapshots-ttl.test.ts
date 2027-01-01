import { mongo, mongoClient } from "./runtime";
import { syncSnapshotRetention } from "packages/launches/history/pipeline-snapshots";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

const MIGRATIONS = join(__dirname, "../../../migrations/mongo");
const DAY = 86_400;

async function apply(name: string) {
  const db = mongoClient.db(mongo.pipelineSnapshots.dbName);
  const commands = JSON.parse(readFileSync(join(MIGRATIONS, name), "utf8"));
  for (const command of commands) {
    await db.command(command);
  }
}

async function usedAtIndex() {
  const indexes = await mongo.pipelineSnapshots.indexes();
  return indexes.find(({ name }) => name === "used_at");
}

// ADR 0027: Mongo expires snapshots through a TTL index that clean_launches
// keeps a day past the Launch retention (#947)
describe("the pipeline snapshots' TTL", () => {
  beforeEach(async () => {
    await mongo.pipelineSnapshots.dropIndex("used_at").catch(() => undefined);
    await apply("000034_add_pipeline_snapshots_used_index.up.json");
  });

  // the longest retention plus a grace day: nothing a kept Launch needs
  // expires before clean_launches lowers it to the setting
  it("is 91 days after the migration", async () => {
    await apply("000035_pipeline_snapshots_used_ttl.up.json");

    expect(await usedAtIndex()).toMatchObject({
      key: { usedAt: 1 },
      expireAfterSeconds: 91 * DAY,
    });
  });

  it("follows keepDays, and is left alone when it already does", async () => {
    await apply("000035_pipeline_snapshots_used_ttl.up.json");

    const changed = await syncSnapshotRetention(30);
    const unchanged = await syncSnapshotRetention(30);

    expect([changed, unchanged]).toEqual([31 * DAY, null]);
    expect(await usedAtIndex()).toMatchObject({
      key: { usedAt: 1 },
      expireAfterSeconds: 31 * DAY,
    });
  });

  it("is gone on the way down, and the sync then changes nothing", async () => {
    await apply("000035_pipeline_snapshots_used_ttl.up.json");
    await apply("000035_pipeline_snapshots_used_ttl.down.json");

    const set = await syncSnapshotRetention(30);

    expect(set).toBeNull();
    const index = await usedAtIndex();
    expect(index).toMatchObject({ key: { usedAt: 1 } });
    expect(index).not.toHaveProperty("expireAfterSeconds");
  });
});
