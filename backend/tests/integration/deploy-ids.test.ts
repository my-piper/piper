import { MONGO_DB, MONGO_URL } from "consts/core";
import { Db, MongoClient } from "mongodb";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const MIGRATION = join(
  __dirname,
  "../../../migrations/mongo/000025_deploy_ids"
);
const COLLECTIONS = [
  "deploys",
  "deployDrafts",
  "deploys_rekeyed",
  "deployDrafts_rekeyed",
];

type Document = { _id: string; [field: string]: unknown };

async function apply(db: Db, direction: "up" | "down") {
  const file = `${MIGRATION}.${direction}.json`;
  for (const command of JSON.parse(readFileSync(file, "utf8"))) {
    await db.command(command);
  }
}

async function ids(db: Db, collection: string) {
  const documents = await db
    .collection<Document>(collection)
    .find({}, { projection: { _id: 1 } })
    .sort({ _id: 1 })
    .toArray();
  return documents.map(({ _id }) => _id);
}

async function collections(db: Db) {
  const listed = await db.listCollections({}, { nameOnly: true }).toArray();
  return listed.map(({ name }) => name);
}

describe("Deploy IDs migration (#778)", () => {
  const client = new MongoClient(MONGO_URL);
  let db: Db;

  beforeAll(async () => {
    await client.connect();
    db = client.db(MONGO_DB);
  });

  beforeEach(async () => {
    for (const name of COLLECTIONS) {
      await db
        .collection(name)
        .drop()
        .catch(() => undefined);
    }
    await db.collection<Document>("deploys").insertMany([
      { _id: "jane_api", prefix: "jane", slug: "api", project: { _id: "p1" } },
      { _id: "a_b_c", prefix: "a", slug: "b_c", project: { _id: "p2" } },
      { _id: "notes", prefix: null, slug: "notes", project: { _id: "p3" } },
      { _id: "old_notes", slug: "old_notes", project: { _id: "p4" } },
    ]);
    await db.collection<Document>("deployDrafts").insertMany([
      { _id: "jane_api", prefix: "jane", slug: "api", whatIsChanged: "Next" },
      { _id: "summary", prefix: null, slug: "summary", whatIsChanged: "New" },
    ]);
  });

  afterAll(async () => {
    for (const name of COLLECTIONS) {
      await db
        .collection(name)
        .drop()
        .catch(() => undefined);
    }
    await client.close();
  });

  it("joins a prefix and slug with «/» and keeps unprefixed IDs", async () => {
    await apply(db, "up");

    expect(await ids(db, "deploys")).toEqual([
      "a/b_c",
      "jane/api",
      "notes",
      "old_notes",
    ]);
    expect(await ids(db, "deployDrafts")).toEqual(["jane/api", "summary"]);
    expect(await collections(db)).not.toContain("deploys_rekeyed");
    expect(await collections(db)).not.toContain("deployDrafts_rekeyed");
  });

  it("keeps every other field of a re-keyed Deploy and Draft", async () => {
    await apply(db, "up");

    expect(
      await db.collection<Document>("deploys").findOne({ _id: "a/b_c" })
    ).toEqual({
      _id: "a/b_c",
      prefix: "a",
      slug: "b_c",
      project: { _id: "p2" },
    });
    expect(
      await db.collection<Document>("deployDrafts").findOne({ _id: "jane/api" })
    ).toEqual({
      _id: "jane/api",
      prefix: "jane",
      slug: "api",
      whatIsChanged: "Next",
    });
  });

  it("lets two addresses that join alike with «_» coexist afterwards", async () => {
    await apply(db, "up");

    await db
      .collection<Document>("deploys")
      .insertOne({ _id: "a_b/c", prefix: "a_b", slug: "c" });

    expect(await ids(db, "deploys")).toContain("a/b_c");
    expect(await ids(db, "deploys")).toContain("a_b/c");
  });

  it("goes back down to the IDs joined with «_»", async () => {
    await apply(db, "up");

    await apply(db, "down");

    expect(await ids(db, "deploys")).toEqual([
      "a_b_c",
      "jane_api",
      "notes",
      "old_notes",
    ]);
    expect(await ids(db, "deployDrafts")).toEqual(["jane_api", "summary"]);
  });

  it("fails down rather than drop a Deploy when two addresses join alike", async () => {
    await apply(db, "up");
    await db
      .collection<Document>("deploys")
      .insertOne({ _id: "a_b/c", prefix: "a_b", slug: "c" });

    const result = apply(db, "down");

    await expect(result).rejects.toThrow(/duplicate key|E11000/);
    expect(await ids(db, "deploys")).toEqual([
      "a/b_c",
      "a_b/c",
      "jane/api",
      "notes",
      "old_notes",
    ]);
  });

  it("fails down, deleting nothing, when a short address joins alike", async () => {
    await apply(db, "up");
    await db
      .collection<Document>("deploys")
      .insertOne({ _id: "a_b_c", prefix: null, slug: "a_b_c" });

    const result = apply(db, "down");

    await expect(result).rejects.toThrow(/duplicate key|E11000/);
    expect(await ids(db, "deploys")).toEqual([
      "a/b_c",
      "a_b_c",
      "jane/api",
      "notes",
      "old_notes",
    ]);
    expect(await ids(db, "deployDrafts")).toEqual(["jane/api", "summary"]);
  });

  it("fails down before touching Deploys when only Drafts collide", async () => {
    await apply(db, "up");
    await db
      .collection<Document>("deployDrafts")
      .insertOne({ _id: "jane_api", prefix: null, slug: "jane_api" });

    const result = apply(db, "down");

    await expect(result).rejects.toThrow(/duplicate key|E11000/);
    expect(await ids(db, "deploys")).toEqual([
      "a/b_c",
      "jane/api",
      "notes",
      "old_notes",
    ]);
    expect(await ids(db, "deployDrafts")).toEqual([
      "jane/api",
      "jane_api",
      "summary",
    ]);
  });
});
