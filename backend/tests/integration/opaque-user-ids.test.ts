import { MONGO_DB, MONGO_URL } from "consts/core";
import { Db, MongoClient } from "mongodb";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const MIGRATIONS = join(__dirname, "../../../migrations/mongo");
const OPAQUE_ID = /^[0-9a-f]{10}$/;
const COLLECTIONS = [
  "users",
  "projects",
  "projectComments",
  "deploys",
  "launches",
  "launchArtefacts",
  "teams",
  "assets",
  "batches",
  "chatMessages",
  "settings",
  "users_opaque_ids",
];

type Document = { _id: string; [field: string]: unknown };

function col(db: Db, name: string) {
  return db.collection<Document>(name);
}

function migration(name: string, direction: "up" | "down"): object[] {
  const file = join(MIGRATIONS, `${name}.${direction}.json`);
  return JSON.parse(readFileSync(file, "utf8"));
}

async function apply(db: Db, name: string, direction: "up" | "down") {
  for (const command of migration(name, direction)) {
    await db.command(command);
  }
}

const up = (db: Db) => apply(db, "000018_opaque_user_ids", "up");
const down = (db: Db) => apply(db, "000018_opaque_user_ids", "down");

async function seed(db: Db) {
  await col(db, "users").insertMany([
    { _id: "jane", name: "Jane", email: "jane@example.com", password: "h" },
    { _id: "bob", name: "bob", email: "bob@example.com" },
    { _id: "assistant", email: "assistant@example.com" },
  ] as never[]);
  await col(db, "projects").insertMany([
    {
      _id: "p1",
      title: "Project one",
      createdBy: { _id: "jane" },
      updatedBy: { _id: "bob" },
    },
    { _id: "p2", title: "Project two", createdBy: { _id: "ghost" } },
    { _id: "p3", title: "Project three" },
  ] as never[]);
  await col(db, "projectComments").insertOne({
    _id: "c1",
    createdBy: { _id: "bob" },
  } as never);
  await col(db, "deploys").insertOne({
    _id: "jane_api",
    prefix: "jane",
    slug: "api",
    project: { _id: "p1", createdBy: { _id: "jane" } },
  } as never);
  await col(db, "launches").insertOne({
    _id: "l1",
    launchedBy: { _id: "bob" },
    project: { _id: "p1", createdBy: { _id: "jane" } },
  } as never);
  await col(db, "launchArtefacts").insertOne({
    _id: "a1",
    launchedBy: { _id: "bob" },
  } as never);
  await col(db, "teams").insertOne({
    _id: "t1",
    name: "Team",
    members: ["jane", "bob", "ghost"],
    createdBy: { _id: "jane" },
  } as never);
  await col(db, "assets").insertOne({
    _id: "as1",
    createdBy: { _id: "jane" },
  } as never);
  await col(db, "batches").insertOne({
    _id: "b1",
    createdBy: { _id: "bob" },
  } as never);
  await col(db, "chatMessages").insertMany([
    { _id: "m1", from: "jane" },
    { _id: "m2", from: "assistant" },
  ] as never[]);
  await col(db, "settings").insertMany([
    { _id: "auth", updatedBy: "jane" },
    { _id: "other", updatedBy: "cli" },
  ] as never[]);
}

async function idOf(db: Db, legacyId: string): Promise<string> {
  const user = await col(db, "users").findOne({ legacyId });
  return user._id;
}

describe("opaque user IDs migration", () => {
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
    await db
      .collection("users")
      .createIndex({ email: 1 }, { name: "email_asc", unique: true });
    await seed(db);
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

  it("gives every user an opaque ID and keeps the login as legacyId and prefix", async () => {
    await up(db);

    const users = await col(db, "users").find().toArray();
    expect(users).toHaveLength(3);
    for (const user of users) {
      expect(user._id).toMatch(OPAQUE_ID);
      expect(user.prefix).toBe(user.legacyId);
    }
    expect(new Set(users.map((u) => u._id)).size).toBe(3);
    expect(users.map((u) => u.legacyId).sort()).toEqual([
      "assistant",
      "bob",
      "jane",
    ]);
    const jane = users.find((u) => u.legacyId === "jane");
    expect(jane).toMatchObject({
      name: "Jane",
      email: "jane@example.com",
      password: "h",
    });
    expect(jane).not.toHaveProperty("newId");
    const collections = await db.listCollections().toArray();
    expect(collections.map((c) => c.name)).not.toContain("users_opaque_ids");
  });

  it("rewrites every stored reference to the new IDs", async () => {
    await up(db);
    const jane = await idOf(db, "jane");
    const bob = await idOf(db, "bob");

    const project = await col(db, "projects").findOne({ _id: "p1" });
    const comment = await col(db, "projectComments").findOne();
    const deploy = await col(db, "deploys").findOne();
    const launch = await col(db, "launches").findOne();
    const artefact = await col(db, "launchArtefacts").findOne();
    const team = await col(db, "teams").findOne();
    const asset = await col(db, "assets").findOne();
    const batch = await col(db, "batches").findOne();
    const message = await col(db, "chatMessages").findOne({ _id: "m1" });
    const settings = await col(db, "settings").findOne({ _id: "auth" });

    expect(project).toMatchObject({
      title: "Project one",
      createdBy: { _id: jane },
      updatedBy: { _id: bob },
    });
    expect(comment.createdBy).toEqual({ _id: bob });
    expect(deploy).toMatchObject({
      prefix: "jane",
      project: { _id: "p1", createdBy: { _id: jane } },
    });
    expect(launch).toMatchObject({
      launchedBy: { _id: bob },
      project: { createdBy: { _id: jane } },
    });
    expect(artefact.launchedBy).toEqual({ _id: bob });
    expect(team).toMatchObject({
      members: [jane, bob, "ghost"],
      createdBy: { _id: jane },
    });
    expect(asset.createdBy).toEqual({ _id: jane });
    expect(batch.createdBy).toEqual({ _id: bob });
    expect(message.from).toBe(jane);
    expect(settings.updatedBy).toBe(jane);
  });

  it("leaves unknown users, missing fields and non-user values alone", async () => {
    await up(db);

    const ghost = await col(db, "projects").findOne({ _id: "p2" });
    const none = await col(db, "projects").findOne({ _id: "p3" });
    const assistant = await col(db, "chatMessages").findOne({ _id: "m2" });
    const cli = await col(db, "settings").findOne({ _id: "other" });

    expect(ghost.createdBy).toEqual({ _id: "ghost" });
    expect(none).not.toHaveProperty("createdBy");
    expect(none).not.toHaveProperty("updatedBy");
    expect(assistant.from).toBe("assistant");
    expect(cli.updatedBy).toBe("cli");
  });

  it("makes prefixes unique", async () => {
    await up(db);

    const insert = col(db, "users").insertOne({
      _id: "0123456789",
      email: "other@example.com",
      prefix: "jane",
    } as never);

    await expect(insert).rejects.toMatchObject({ code: 11000 });
  });

  it("restores the logins on down and keeps users created since", async () => {
    await up(db);
    await col(db, "users").insertOne({
      _id: "abcdef0123",
      email: "new@example.com",
      prefix: "abcdef0123",
    } as never);
    await col(db, "projects").insertOne({
      _id: "p4",
      title: "Project four",
      createdBy: { _id: "abcdef0123" },
    } as never);

    await down(db);

    const users = await col(db, "users").find().toArray();
    expect(users.map((u) => u._id).sort()).toEqual([
      "abcdef0123",
      "assistant",
      "bob",
      "jane",
    ]);
    const jane = users.find((u) => u._id === "jane");
    expect(jane).not.toHaveProperty("legacyId");
    expect(jane).not.toHaveProperty("prefix");
    expect(await col(db, "projects").findOne({ _id: "p1" })).toMatchObject({
      createdBy: { _id: "jane" },
      updatedBy: { _id: "bob" },
    });
    expect(
      (await col(db, "projects").findOne({ _id: "p4" })).createdBy
    ).toEqual({ _id: "abcdef0123" });
    expect((await col(db, "teams").findOne()).members).toEqual([
      "jane",
      "bob",
      "ghost",
    ]);
    expect((await col(db, "chatMessages").findOne({ _id: "m1" })).from).toBe(
      "jane"
    );
    const indexes = (await col(db, "users").indexes()).map((i) => i.name);
    expect(indexes).not.toContain("prefix_unique");
    expect(indexes).not.toContain("legacyId_asc");
  });

  it("drops legacyId and its index and keeps the prefix", async () => {
    await up(db);
    const janeId = await idOf(db, "jane");

    await apply(db, "000019_drop_users_legacy_id", "up");

    const users = await col(db, "users").find().toArray();
    for (const user of users) {
      expect(user).not.toHaveProperty("legacyId");
    }
    expect(users.find((u) => u._id === janeId)).toMatchObject({
      prefix: "jane",
    });
    const indexes = (await col(db, "users").indexes()).map((i) => i.name);
    expect(indexes).not.toContain("legacyId_asc");
    expect(indexes).toContain("prefix_unique");
  });
});
