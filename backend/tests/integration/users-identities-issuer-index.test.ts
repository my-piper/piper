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

function identity(issuer: string, subject: string) {
  return {
    provider: "oidc",
    issuer,
    subject,
    email: `${subject}@example.com`,
    linkedAt: new Date(),
  };
}

describe("users identities index with the issuer", () => {
  const client = new MongoClient(MONGO_URL);
  let db: Db;

  beforeAll(async () => {
    await client.connect();
    db = client.db(MONGO_DB);
  });

  beforeEach(async () => {
    await db
      .collection("users")
      .drop()
      .catch(() => undefined);
    await db.createCollection("users");
    await apply(db, "000009_add_users_identities_index.up.json");
    await apply(db, "000013_add_issuer_to_users_identities_index.up.json");
  });

  afterAll(async () => {
    await db
      .collection("users")
      .drop()
      .catch(() => undefined);
    await client.close();
  });

  it("allows the same subject under two issuers", async () => {
    const users = db.collection<{ _id: string }>("users");
    await users.insertOne({
      _id: "jane",
      identities: [identity("https://old.test/", "s1")],
    } as never);

    await users.insertOne({
      _id: "john",
      identities: [identity("https://new.test/", "s1")],
    } as never);

    expect(await users.countDocuments()).toBe(2);
  });

  it("rejects a second user with the same issuer and subject", async () => {
    const users = db.collection<{ _id: string }>("users");
    await users.insertOne({
      _id: "jane",
      identities: [identity("https://old.test/", "s1")],
    } as never);

    const insert = users.insertOne({
      _id: "john",
      identities: [identity("https://old.test/", "s1")],
    } as never);

    await expect(insert).rejects.toMatchObject({ code: 11000 });
  });

  it("restores the old index on down", async () => {
    await apply(db, "000013_add_issuer_to_users_identities_index.down.json");

    const names = (await db.collection("users").indexes()).map((i) => i.name);

    expect(names).toContain("identities_provider_subject");
    expect(names).not.toContain("identities_provider_issuer_subject");
  });
});
