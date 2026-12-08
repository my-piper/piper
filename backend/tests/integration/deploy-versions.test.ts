import "./runtime";
import mongo from "app/mongo";
import redis from "app/redis";
import { MONGO_DB, MONGO_URL } from "consts/core";
import { ConflictError } from "types/errors";
import { deployStore } from "packages/deploy/mongo-redis-store";
import { Db, MongoClient } from "mongodb";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const MIGRATION = join(
  __dirname,
  "../../../migrations/mongo/000026_deploy_versions"
);
const COLLECTIONS = [
  "deploys",
  "deployAddresses",
  "deployDrafts",
  "deploys_versioned",
  "deploys_versions",
  "deploys_unversioned",
];

type Document = { _id: string; [field: string]: unknown };

const client = new MongoClient(MONGO_URL);
let db: Db;

async function apply(direction: "up" | "down") {
  const file = `${MIGRATION}.${direction}.json`;
  for (const command of JSON.parse(readFileSync(file, "utf8"))) {
    await db.command(command);
  }
}

async function collections() {
  const listed = await db.listCollections({}, { nameOnly: true }).toArray();
  return listed.map(({ name }) => name);
}

async function indexes(collection: string) {
  const listed = await db.collection(collection).indexes();
  return listed.map(({ name }) => name).sort();
}

async function dropAll() {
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
  await dropAll();
  await redis.flushDb();
});

afterAll(async () => {
  await dropAll();
  await client.close();
});

describe("Deploy versions migration (#785)", () => {
  const DEPLOYED_AT = new Date("2026-11-01T10:00:00.000Z");

  beforeEach(async () => {
    await db.collection<Document>("deploys").insertMany([
      {
        _id: "jane/api",
        prefix: "jane",
        slug: "api",
        deployedAt: DEPLOYED_AT,
        deployedBy: { _id: "jane" },
        draftedBy: { _id: "joe" },
        draftedAt: DEPLOYED_AT,
        whatIsChanged: "Shorter answers",
        project: { _id: "p1", title: "API" },
      },
      {
        _id: "notes",
        prefix: "",
        slug: "notes",
        deployedAt: DEPLOYED_AT,
        project: { _id: "p2" },
      },
      { _id: "old", slug: "old" },
    ]);
  });

  it("makes each Deploy version 1 of its address, under a new ObjectId", async () => {
    await apply("up");

    const versions = await db
      .collection<Document>("deploys")
      .find()
      .sort({ slug: 1 })
      .toArray();
    expect(versions).toEqual([
      {
        _id: expect.stringMatching(/^[a-f0-9]{24}$/),
        prefix: "jane",
        slug: "api",
        version: 1,
        deployedAt: DEPLOYED_AT,
        deployedBy: { _id: "jane" },
        draftedBy: { _id: "joe" },
        draftedAt: DEPLOYED_AT,
        whatIsChanged: "Shorter answers",
        project: { _id: "p1", title: "API" },
      },
      {
        _id: expect.stringMatching(/^[a-f0-9]{24}$/),
        prefix: null,
        slug: "notes",
        version: 1,
        deployedAt: DEPLOYED_AT,
        project: { _id: "p2" },
      },
      {
        _id: expect.stringMatching(/^[a-f0-9]{24}$/),
        prefix: null,
        slug: "old",
        version: 1,
      },
    ]);
  });

  it("points each address to its version as current", async () => {
    await apply("up");

    const api = await db
      .collection<Document>("deploys")
      .findOne({ slug: "api" });
    const old = await db
      .collection<Document>("deploys")
      .findOne({ slug: "old" });
    expect(
      await db
        .collection<Document>("deployAddresses")
        .findOne({ _id: "jane/api" })
    ).toEqual({
      _id: "jane/api",
      prefix: "jane",
      slug: "api",
      project: "p1",
      current: api._id,
      versions: [api._id],
      currentSince: DEPLOYED_AT,
      currentBy: { _id: "jane" },
      lastVersion: 1,
    });
    expect(
      await db.collection<Document>("deployAddresses").findOne({ _id: "old" })
    ).toEqual({
      _id: "old",
      prefix: null,
      slug: "old",
      project: null,
      current: old._id,
      versions: [old._id],
      currentSince: expect.any(Date),
      lastVersion: 1,
    });
  });

  it("indexes the versions and addresses and leaves no work collections", async () => {
    await apply("up");

    expect(await indexes("deploys")).toEqual([
      "_id_",
      "address_version",
      "project_deployed",
    ]);
    expect(await indexes("deployAddresses")).toEqual([
      "_id_",
      "prefix",
      "project",
    ]);
    expect(await collections()).not.toContain("deploys_versioned");
    expect(await collections()).not.toContain("deploys_versions");
  });

  it("goes back down to the current versions keyed by address", async () => {
    await apply("up");
    const api = await db
      .collection<Document>("deploys")
      .findOne({ slug: "api" });
    await db.collection<Document>("deploys").insertOne({
      ...api,
      _id: "0123456789abcdef01234567",
      version: 2,
      whatIsChanged: "Older answers",
    });

    await apply("down");

    expect(
      await db.collection<Document>("deploys").find().sort({ _id: 1 }).toArray()
    ).toEqual([
      {
        _id: "jane/api",
        prefix: "jane",
        slug: "api",
        deployedAt: DEPLOYED_AT,
        deployedBy: { _id: "jane" },
        draftedBy: { _id: "joe" },
        draftedAt: DEPLOYED_AT,
        whatIsChanged: "Shorter answers",
        project: { _id: "p1", title: "API" },
      },
      {
        _id: "notes",
        prefix: null,
        slug: "notes",
        deployedAt: DEPLOYED_AT,
        project: { _id: "p2" },
      },
      { _id: "old", prefix: null, slug: "old" },
    ]);
    expect(await indexes("deploys")).toEqual(["_id_"]);
    expect(await collections()).not.toContain("deployAddresses");
    expect(await collections()).not.toContain("deploys_unversioned");
  });
});

describe("Deploy versions in Mongo and Redis", () => {
  const ADDRESS = { prefix: "jane", slug: "api" };

  beforeEach(async () => {
    await db.collection<Document>("deploys").insertOne({ _id: "seed" });
    await apply("up");
    await db.collection("deploys").deleteMany({});
    await db.collection("deployAddresses").deleteMany({});
  });

  function version(whatIsChanged: string, deployedAt: string) {
    return {
      whatIsChanged,
      deployedAt: new Date(deployedAt),
      project: { _id: "p1" },
    };
  }

  it("numbers versions per address and never reuses a number", async () => {
    const first = await deployStore.addVersion(
      ADDRESS,
      "p1",
      version("First version", "2026-11-01T00:00:00Z")
    );
    const second = await deployStore.addVersion(
      ADDRESS,
      "p1",
      version("Second version", "2026-11-02T00:00:00Z")
    );
    await deployStore.setCurrent(ADDRESS, "p1", first._id, {
      since: new Date("2026-11-03T00:00:00Z"),
    });
    await deployStore.removeVersion(ADDRESS, second._id);

    const third = await deployStore.addVersion(
      ADDRESS,
      "p1",
      version("Third version", "2026-11-04T00:00:00Z")
    );

    expect([first.version, second.version, third.version]).toEqual([1, 2, 3]);
    expect(await deployStore.getAddress(ADDRESS)).toMatchObject({
      _id: "jane/api",
      project: "p1",
      current: first._id,
      lastVersion: 3,
    });
  });

  it("refuses another Project's address with ConflictError", async () => {
    await deployStore.addVersion(
      ADDRESS,
      "p1",
      version("First version", "2026-11-01T00:00:00Z")
    );

    const added = deployStore.addVersion(
      ADDRESS,
      "p2",
      version("Taken", "2026-11-02T00:00:00Z")
    );

    await expect(added).rejects.toBeInstanceOf(ConflictError);
    expect(await mongo.deploys.countDocuments()).toBe(1);
  });

  it("keeps the current version and pages the list newest first", async () => {
    const first = await deployStore.addVersion(
      ADDRESS,
      "p1",
      version("First version", "2026-11-01T00:00:00Z")
    );
    const second = await deployStore.addVersion(
      ADDRESS,
      "p1",
      version("Second version", "2026-11-02T00:00:00Z")
    );
    await deployStore.setCurrent(ADDRESS, "p1", second._id, {
      since: new Date("2026-11-02T00:00:00Z"),
      by: "jane",
    });

    const removed = await deployStore.removeVersion(ADDRESS, second._id);
    const page = await deployStore.listVersions({ project: "p1", limit: 1 });
    const next = await deployStore.listVersions({
      project: "p1",
      after: page[0]._id,
      limit: 1,
    });

    expect(removed).toBe(false);
    expect(
      page.map(({ _id, version, current }) => ({ _id, version, current }))
    ).toEqual([{ _id: second._id, version: 2, current: true }]);
    expect(page[0].currentBy?._id).toBe("jane");
    expect(next.map(({ _id, current }) => ({ _id, current }))).toEqual([
      { _id: first._id, current: false },
    ]);
  });

  it("answers 409 to a duplicate key from another Project's concurrent claim", async () => {
    await mongo.deployAddresses.insertOne({
      _id: "jane/api",
      prefix: "jane",
      slug: "api",
      project: "p2",
      current: null,
      versions: [],
      lastVersion: 0,
    } as { _id: string });

    const added = deployStore.addVersion(
      ADDRESS,
      "p1",
      version("Taken", "2026-11-02T00:00:00Z")
    );

    await expect(added).rejects.toBeInstanceOf(ConflictError);
    expect(await mongo.deploys.countDocuments()).toBe(0);
  });

  it("lets a deleted version never be made current again", async () => {
    const first = await deployStore.addVersion(
      ADDRESS,
      "p1",
      version("First version", "2026-11-01T00:00:00Z")
    );
    const second = await deployStore.addVersion(
      ADDRESS,
      "p1",
      version("Second version", "2026-11-02T00:00:00Z")
    );
    await deployStore.setCurrent(ADDRESS, "p1", second._id, {
      since: new Date(),
    });

    const removed = await deployStore.removeVersion(ADDRESS, first._id);
    const pointed = await deployStore.setCurrent(ADDRESS, "p1", first._id, {
      since: new Date(),
    });

    expect([removed, pointed]).toEqual([true, false]);
    expect(await deployStore.getVersion(first._id)).toBeNull();
    expect(await deployStore.getAddress(ADDRESS)).toMatchObject({
      current: second._id,
      versions: [second._id],
    });
  });

  it("refuses to point another Project's address to a stale version", async () => {
    const stale = await deployStore.addVersion(
      ADDRESS,
      "p1",
      version("First version", "2026-11-01T00:00:00Z")
    );
    // another Project's claim, numbered past the stale version
    await mongo.deployAddresses.replaceOne(
      { _id: "jane/api" },
      {
        prefix: "jane",
        slug: "api",
        project: "p2",
        current: null,
        versions: [],
        lastVersion: 5,
      }
    );
    const taken = await deployStore.addVersion(ADDRESS, "p2", {
      ...version("Taken", "2026-11-02T00:00:00Z"),
      project: { _id: "p2" },
    });
    await deployStore.setCurrent(ADDRESS, "p2", taken._id, {
      since: new Date(),
    });

    const pointed = await deployStore.setCurrent(ADDRESS, "p1", stale._id, {
      since: new Date(),
    });

    expect(pointed).toBe(false);
    expect(await deployStore.getAddress(ADDRESS)).toMatchObject({
      project: "p2",
      current: taken._id,
    });
  });

  it("drops a version no address keeps when its number is given again", async () => {
    const stale = await deployStore.addVersion(
      ADDRESS,
      "p1",
      version("First version", "2026-11-01T00:00:00Z")
    );
    await mongo.deployAddresses.deleteOne({ _id: "jane/api" });

    const taken = await deployStore.addVersion(ADDRESS, "p2", {
      ...version("Taken", "2026-11-02T00:00:00Z"),
      project: { _id: "p2" },
    });

    expect(taken.version).toBe(1);
    expect(await deployStore.getVersion(stale._id)).toBeNull();
    expect(await deployStore.getVersion(taken._id)).toMatchObject({
      project: { _id: "p2" },
    });
  });

  it("lists nothing after an unknown cursor", async () => {
    await deployStore.addVersion(
      ADDRESS,
      "p1",
      version("First version", "2026-11-01T00:00:00Z")
    );

    const page = await deployStore.listVersions({
      project: "p1",
      after: "0123456789abcdef01234567",
      limit: 20,
    });

    expect(page).toEqual([]);
  });

  it("takes no version at an address being removed", async () => {
    await deployStore.addVersion(
      ADDRESS,
      "p1",
      version("First version", "2026-11-01T00:00:00Z")
    );
    await mongo.deployAddresses.updateOne(
      { _id: "jane/api" },
      { $set: { removing: true } }
    );

    const added = deployStore.addVersion(
      ADDRESS,
      "p1",
      version("Second version", "2026-11-02T00:00:00Z")
    );

    await expect(added).rejects.toBeInstanceOf(ConflictError);
    expect(await mongo.deploys.countDocuments()).toBe(1);
  });

  it("removes every version, the address and the live copy", async () => {
    const { _id } = await deployStore.addVersion(
      ADDRESS,
      "p1",
      version("First version", "2026-11-01T00:00:00Z")
    );
    await deployStore.setCurrent(ADDRESS, "p1", _id, { since: new Date() });
    await deployStore.setLive(ADDRESS, JSON.stringify({ _id }));

    const live = await deployStore.removeLive(ADDRESS);
    const stored = await deployStore.removeAddress(ADDRESS);

    expect([live, stored]).toEqual([true, true]);
    expect(await redis.get("deploy:jane:api")).toBeNull();
    expect(await mongo.deploys.countDocuments()).toBe(0);
    expect(await deployStore.getAddress(ADDRESS)).toBeNull();
  });
});
