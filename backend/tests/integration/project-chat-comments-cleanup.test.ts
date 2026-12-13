import { MONGO_DB, MONGO_URL } from "consts/core";
import { Db, Document as MongoDocument, MongoClient } from "mongodb";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const MIGRATIONS = join(__dirname, "../../../migrations/mongo");
const INDEXES = "000028_add_project_chat_comments_indexes";
const ORPHANS = "000029_delete_orphan_chat_comments";
const COLLECTIONS = ["projects", "chatMessages", "projectComments"];

type Document = { _id: string; [field: string]: unknown };

async function apply(db: Db, name: string, direction: "up" | "down") {
  const file = join(MIGRATIONS, `${name}.${direction}.json`);
  for (const command of JSON.parse(readFileSync(file, "utf8"))) {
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

function winning(explained: MongoDocument) {
  const planner = explained.queryPlanner as Record<string, unknown>;
  return stages(planner.winningPlan as Record<string, unknown>);
}

async function indexNames(db: Db, collection: string) {
  return (await db.collection(collection).indexes()).map(({ name }) => name);
}

describe("chat messages and comments of a Project (#893)", () => {
  const client = new MongoClient(MONGO_URL);
  let db: Db;

  async function drop() {
    for (const name of COLLECTIONS) {
      await db
        .collection(name)
        .drop()
        .catch(() => undefined);
    }
  }

  beforeAll(async () => {
    await client.connect();
    db = client.db(MONGO_DB);
  });

  beforeEach(async () => {
    await drop();
    for (const name of COLLECTIONS) {
      await db.createCollection(name);
    }
  });

  afterAll(async () => {
    await drop();
    await client.close();
  });

  describe("indexes", () => {
    beforeEach(async () => {
      await apply(db, INDEXES, "up");
      await db.collection<Document>("chatMessages").insertMany(
        Array.from({ length: 30 }, (_, i) => ({
          _id: `message-${i}`,
          project: `project-${i % 3}`,
          createdAt: new Date(Date.now() - i * 1000),
        }))
      );
      await db.collection<Document>("projectComments").insertMany(
        Array.from({ length: 30 }, (_, i) => ({
          _id: `comment-${String(i).padStart(2, "0")}`,
          project: `project-${i % 3}`,
        }))
      );
    });

    it.each([1, -1] as const)(
      "reads a Project's chat by time (%i) without sorting in memory",
      async (order) => {
        const explained = await db
          .collection<Document>("chatMessages")
          .find({ project: "project-1" })
          .sort({ createdAt: order })
          .explain("queryPlanner");

        const plan = winning(explained);
        expect(plan.map(({ stage }) => stage)).not.toContain("SORT");
        expect(plan.map(({ indexName }) => indexName)).toContain(
          "project_created"
        );
      }
    );

    it("pages a Project's comments newest first without sorting in memory", async () => {
      const explained = await db
        .collection<Document>("projectComments")
        .find({ project: "project-1", _id: { $lt: "comment-20" } })
        .sort({ _id: -1 })
        .limit(10)
        .explain("queryPlanner");

      const plan = winning(explained);
      expect(plan.map(({ stage }) => stage)).not.toContain("SORT");
      expect(plan.map(({ indexName }) => indexName)).toContain("project_id");
    });

    it.each([
      ["chatMessages", "project_created"],
      ["projectComments", "project_id"],
    ])("deletes a Project's %s through %s", async (collection, index) => {
      const explained = await db.command({
        explain: {
          delete: collection,
          deletes: [{ q: { project: "project-1" }, limit: 0 }],
        },
        verbosity: "queryPlanner",
      });

      const plan = winning(explained);
      expect(plan.map(({ stage }) => stage)).not.toContain("COLLSCAN");
      expect(plan.map(({ indexName }) => indexName)).toContain(index);
    });

    it("drops the indexes on the way down", async () => {
      await apply(db, INDEXES, "down");

      expect(await indexNames(db, "chatMessages")).not.toContain(
        "project_created"
      );
      expect(await indexNames(db, "projectComments")).not.toContain(
        "project_id"
      );
    });
  });

  describe("orphan sweep", () => {
    beforeEach(async () => {
      await apply(db, INDEXES, "up");
      await db
        .collection<Document>("projects")
        .insertOne({ _id: "live", title: "Live" });
      await db.collection<Document>("chatMessages").insertMany([
        { _id: "m1", project: "live", from: "user", message: "Hi" },
        { _id: "m2", project: "gone", from: "user", message: "Hi" },
        { _id: "m3", project: "gone", from: "assistant", message: "Hello" },
      ]);
      await db.collection<Document>("projectComments").insertMany([
        { _id: "c1", project: "live", message: "Looks good" },
        { _id: "c2", project: "gone", message: "Old" },
      ]);
    });

    it("deletes the chat and comments of Projects that no longer exist", async () => {
      await apply(db, ORPHANS, "up");

      const messages = await db
        .collection<Document>("chatMessages")
        .find()
        .toArray();
      const comments = await db
        .collection<Document>("projectComments")
        .find()
        .toArray();
      expect(messages).toEqual([
        { _id: "m1", project: "live", from: "user", message: "Hi" },
      ]);
      expect(comments).toEqual([
        { _id: "c1", project: "live", message: "Looks good" },
      ]);
    });

    it("keeps the collections' indexes", async () => {
      await apply(db, ORPHANS, "up");

      expect(await indexNames(db, "chatMessages")).toContain("project_created");
      expect(await indexNames(db, "projectComments")).toContain("project_id");
    });

    it("changes nothing when applied again", async () => {
      await apply(db, ORPHANS, "up");

      await apply(db, ORPHANS, "up");

      expect(await db.collection("chatMessages").countDocuments()).toBe(1);
      expect(await db.collection("projectComments").countDocuments()).toBe(1);
    });
  });
});
