import "./runtime";
import mongo from "app/mongo";
import redis from "app/redis";
import { DeployRequest } from "models/deploy-request";
import { Project } from "models/project";
import { User } from "models/user";
import {
  freeze,
  keepProjectVersions,
  keepVersions,
  makeLive,
} from "packages/deploy";
import { deployStore } from "packages/deploy/mongo-redis-store";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// Keeping the last versions of each Deploy address (#786) on real Mongo and
// Redis: project p1 holds jane/api.
const ADDRESS = { prefix: "jane", slug: "api" };
const OWNER = new User({ _id: "jane" });

async function clear() {
  await mongo.deploys.deleteMany({});
  await mongo.deployAddresses.deleteMany({});
  await mongo.projects.deleteMany({ _id: "p1" });
  await redis.flushDb();
}

beforeEach(clear);

afterAll(clear);

async function setKeep(keepDeploys?: number) {
  await mongo.projects.replaceOne(
    { _id: "p1" },
    {
      _id: "p1",
      createdBy: { _id: "jane" },
      ...(keepDeploys && { keepDeploys }),
    },
    { upsert: true }
  );
}

// deploys p1 at the address once a day from Jan 1st
async function deployDays(count: number, slug = ADDRESS.slug) {
  const project = new Project({
    _id: "p1",
    title: "API project",
    createdBy: OWNER,
  });
  const deployed: string[] = [];
  for (let day = 1; day <= count; day += 1) {
    vi.setSystemTime(new Date(Date.UTC(2026, 0, day)));
    const { _id } = await freeze(
      project,
      new DeployRequest({
        prefix: ADDRESS.prefix,
        slug,
        whatIsChanged: `The change of day ${day}`,
      }),
      OWNER
    );
    deployed.push(_id);
  }
  vi.useRealTimers();
  return deployed;
}

async function stored(slug = ADDRESS.slug) {
  const versions = await mongo.deploys
    .find({ prefix: "jane", slug }, { projection: { version: 1 } })
    .sort({ version: 1 })
    .toArray();
  return versions.map((found) => (found as { version?: number }).version);
}

describe("keeping the last Deploy versions in Mongo", () => {
  it("cleans up after each new version", async () => {
    await setKeep(2);

    const deployed = await deployDays(4);

    expect(await stored()).toEqual([3, 4]);
    expect(await deployStore.getAddress(ADDRESS)).toMatchObject({
      current: deployed[3],
      versions: [deployed[2], deployed[3]],
      lastVersion: 4,
    });
    expect(JSON.parse(await redis.get("deploy:jane:api"))).toMatchObject({
      _id: deployed[3],
    });
  });

  it("keeps every version without the setting", async () => {
    await setKeep();

    await deployDays(3);

    expect(await stored()).toEqual([1, 2, 3]);
  });

  it("keeps an older current version and the newest other", async () => {
    await setKeep();
    const deployed = await deployDays(4);
    const first = await deployStore.getVersion(deployed[0]);
    await makeLive(first, { since: new Date(), by: "jane" });

    const deleted = await keepVersions(ADDRESS, 2);

    expect(deleted.sort()).toEqual([deployed[1], deployed[2]].sort());
    expect(await stored()).toEqual([1, 4]);
    expect(await deployStore.getAddress(ADDRESS)).toMatchObject({
      current: deployed[0],
    });
  });

  it("cleans up every address of the Project when the setting changes", async () => {
    await setKeep();
    await deployDays(3);
    await deployDays(3, "notes");

    await keepProjectVersions("p1", 2);

    expect(await stored()).toEqual([2, 3]);
    expect(await stored("notes")).toEqual([2, 3]);
  });
});
