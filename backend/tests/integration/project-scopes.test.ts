import "./runtime";
import { MONGO_DB, MONGO_URL } from "consts/core";
import { Db, MongoClient } from "mongodb";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const MIGRATION = join(
  __dirname,
  "../../../migrations/mongo/000044_project_scopes"
);
const COLLECTIONS = ["projects", "deploys", "deployAddresses", "scopeClaims"];

type Document = { _id: string; [field: string]: unknown };

const client = new MongoClient(MONGO_URL);
let db: Db;

async function apply(direction: "up" | "down") {
  const file = `${MIGRATION}.${direction}.json`;
  for (const command of JSON.parse(readFileSync(file, "utf8"))) {
    await db.command(command);
  }
}

async function dropAll() {
  for (const name of COLLECTIONS) {
    await db
      .collection(name)
      .drop()
      .catch(() => undefined);
  }
}

// a version at an address of a Project, current or not
async function version(
  _id: string,
  project: string,
  scope: object | undefined,
  { deployedAt, current = true }: { deployedAt: string; current?: boolean }
) {
  await db.collection<Document>("deploys").insertOne({
    _id,
    deployedAt: new Date(deployedAt),
    ...(scope && { scope }),
  });
  await db.collection<Document>("deployAddresses").insertOne({
    _id: `address-${_id}`,
    project,
    current: current ? _id : `older-${_id}`,
    versions: [_id],
  });
}

async function scopeOf(project: string) {
  const found = await db
    .collection<Document>("projects")
    .findOne({ _id: project });
  return found?.["scope"];
}

beforeAll(async () => {
  await client.connect();
  db = client.db(MONGO_DB);
});

beforeEach(async () => {
  await dropAll();
});

afterAll(async () => {
  await dropAll();
  await client.close();
});

describe("Project Scopes migration (#1059)", () => {
  beforeEach(async () => {
    await db.collection<Document>("projects").insertMany(
      ["newest", "inactive", "invalid", "older", "none"].map((_id) => ({
        _id,
        title: _id,
        pipeline: {
          deploy: {
            slug: `${_id}_api`,
            scope: { id: "stale", activated: true, maxConcurrent: 1 },
          },
        },
      }))
    );
  });

  it("gives a Project the activated Scope of its newest current version", async () => {
    await version(
      "a",
      "newest",
      { id: "scope_old", activated: true, maxConcurrent: 2 },
      { deployedAt: "2026-11-01T00:00:00Z" }
    );
    await version(
      "b",
      "newest",
      { id: "scope_new", activated: true, maxConcurrent: 5 },
      { deployedAt: "2026-12-01T00:00:00Z" }
    );

    await apply("up");

    expect(await scopeOf("newest")).toEqual({
      id: "scope_new",
      maxConcurrent: 5,
    });
  });

  it("drops inactive and invalid Scopes, and those of versions not current", async () => {
    await version(
      "c",
      "inactive",
      { id: "scope_off", activated: false, maxConcurrent: 2 },
      { deployedAt: "2026-12-01T00:00:00Z" }
    );
    await version(
      "d",
      "invalid",
      { id: "scope-bad", activated: true, maxConcurrent: 2 },
      { deployedAt: "2026-12-01T00:00:00Z" }
    );
    await version(
      "e",
      "invalid",
      { id: "scope_zero", activated: true, maxConcurrent: 0 },
      { deployedAt: "2026-12-02T00:00:00Z" }
    );
    await version(
      "f",
      "older",
      { id: "scope_gone", activated: true, maxConcurrent: 2 },
      { deployedAt: "2026-12-01T00:00:00Z", current: false }
    );

    await apply("up");

    expect(await scopeOf("inactive")).toBeUndefined();
    expect(await scopeOf("invalid")).toBeUndefined();
    expect(await scopeOf("older")).toBeUndefined();
    expect(await scopeOf("none")).toBeUndefined();
  });

  it("claims each migrated scope id for its Project, keeping existing claims (ADR 0033)", async () => {
    await version(
      "a",
      "newest",
      { id: "scope_new", activated: true, maxConcurrent: 5 },
      { deployedAt: "2026-12-01T00:00:00Z" }
    );
    await version(
      "b",
      "older",
      { id: "scope_held", activated: true, maxConcurrent: 2 },
      { deployedAt: "2026-12-01T00:00:00Z" }
    );
    const heldSince = new Date("2026-12-01T00:00:00Z");
    await db
      .collection<{
        _id: string;
        project: string;
        claimedAt: Date;
      }>("scopeClaims")
      .insertOne({ _id: "scope_held", project: "none", claimedAt: heldSince });

    await apply("up");
    const claims = await db
      .collection<Document>("scopeClaims")
      .find({}, { sort: { _id: 1 } })
      .toArray();

    expect(claims).toEqual([
      { _id: "scope_held", project: "none", claimedAt: heldSince },
      { _id: "scope_new", project: "newest", claimedAt: expect.any(Date) },
    ]);
  });

  it("takes the Scope out of every pipeline's deploy config", async () => {
    await apply("up");

    const projects = await db.collection<Document>("projects").find().toArray();

    expect(projects.map(({ pipeline }) => pipeline)).toEqual(
      projects.map(({ _id }) => ({ deploy: { slug: `${_id}_api` } }))
    );
  });

  it("puts a Project's Scope back into its deploy config when rolled back", async () => {
    await version(
      "a",
      "newest",
      { id: "scope_new", activated: true, maxConcurrent: 5 },
      { deployedAt: "2026-12-01T00:00:00Z" }
    );
    await apply("up");

    await apply("down");
    const project = await db
      .collection<Document>("projects")
      .findOne({ _id: "newest" });

    expect(project?.["scope"]).toBeUndefined();
    expect(project?.["pipeline"]).toEqual({
      deploy: {
        slug: "newest_api",
        scope: { id: "scope_new", activated: true, maxConcurrent: 5 },
      },
    });
  });
});
