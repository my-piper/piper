import { MONGO_DB, MONGO_URL } from "consts/core";
import { Db, MongoClient } from "mongodb";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

type Doc = { _id: string; [field: string]: unknown };

const MIGRATIONS = join(__dirname, "../../../migrations/mongo");

function migration(direction: "up" | "down"): object[] {
  const file = join(MIGRATIONS, `000032_drop_chat_messages.${direction}.json`);
  return JSON.parse(readFileSync(file, "utf8"));
}

async function apply(db: Db, direction: "up" | "down") {
  for (const command of migration(direction)) {
    await db.command(command);
  }
}

async function collections(db: Db) {
  return (await db.listCollections().toArray()).map(({ name }) => name);
}

describe("drop chat messages migration (#917)", () => {
  const client = new MongoClient(MONGO_URL);
  let db: Db;

  async function drop() {
    for (const name of ["chatMessages", "projectComments"]) {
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

  beforeEach(drop);

  afterAll(async () => {
    await drop();
    await client.close();
  });

  it("drops the assistant chat and keeps the comments", async () => {
    await db
      .collection<Doc>("chatMessages")
      .insertOne({ _id: "m1", project: "p1", from: "assistant" });
    await db
      .collection<Doc>("projectComments")
      .insertOne({ _id: "c1", project: "p1", message: "Hello" });

    await apply(db, "up");

    expect(await collections(db)).not.toContain("chatMessages");
    expect(await db.collection("projectComments").countDocuments()).toBe(1);
  });

  it("succeeds on a database without the chat", async () => {
    await expect(apply(db, "up")).resolves.toBeUndefined();

    expect(await collections(db)).not.toContain("chatMessages");
  });

  it("has no down step: the chat is gone", () => {
    const down = migration("down");

    expect(down).toEqual([]);
  });
});
