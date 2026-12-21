import "./runtime";
import mongo from "app/mongo";
import redis from "app/redis";
import { ConflictError } from "types/errors";
import { DeployRequest } from "models/deploy-request";
import { Project } from "models/project";
import { RunScope } from "models/run-scope";
import { User } from "models/user";
import { freeze, releaseScopes } from "packages/deploy";
import { deployStore } from "packages/deploy/mongo-redis-store";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

// Scope ids claimed by a Project (#1051, ADR 0033) on real Mongo: p1 and p2
// are two Projects.
const SCOPE = "shared_scope";

async function clear() {
  await mongo.deploys.deleteMany({});
  await mongo.deployAddresses.deleteMany({});
  await mongo.deployDrafts.deleteMany({});
  await mongo.scopeClaims.deleteMany({});
  await redis.flushDb();
}

beforeEach(clear);

afterAll(clear);

function deployP1(slug: string, scope?: string) {
  return freeze(
    new Project({
      _id: "p1",
      title: "P1",
      createdBy: new User({ _id: "jane" }),
    }),
    new DeployRequest({
      prefix: "jane",
      slug,
      whatIsChanged: "A change worth deploying",
      ...(scope && {
        scope: new RunScope({ id: scope, activated: true, maxConcurrent: 1 }),
      }),
    })
  );
}

describe("claiming a scope id in Mongo", () => {
  it("keeps the first Project's claim and refuses another one", async () => {
    await deployStore.claimScope(SCOPE, "p1");

    const again = deployStore.claimScope(SCOPE, "p1");
    const other = deployStore.claimScope(SCOPE, "p2");

    await expect(again).resolves.toBeInstanceOf(Date);
    await expect(other).rejects.toThrow(
      new ConflictError("This scope ID is used by another Project")
    );
    expect(await deployStore.scopeHolder(SCOPE)).toBe("p1");
  });

  it("lets only one of two first claims win", async () => {
    const results = await Promise.allSettled([
      deployStore.claimScope(SCOPE, "p1"),
      deployStore.claimScope(SCOPE, "p2"),
    ]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1
    );
    expect(await mongo.scopeClaims.countDocuments({ _id: SCOPE })).toBe(1);
  });

  it("lists the scope ids a Project holds", async () => {
    await deployStore.claimScope("first_scope", "p1");
    await deployStore.claimScope("second_scope", "p1");
    await deployStore.claimScope("third_scope", "p2");

    const scopes = await deployStore.projectScopes("p1");

    expect(scopes.sort()).toEqual(["first_scope", "second_scope"]);
  });
});

describe("a scope id in use", () => {
  it("is in use while the current version at an address names it", async () => {
    await deployP1("api", SCOPE);

    expect(await deployStore.scopeInUse(SCOPE, "p1")).toBe(true);
    expect(await deployStore.scopeInUse(SCOPE, "p2")).toBe(false);
  });

  it("is no longer in use once only an older version names it", async () => {
    await deployP1("api", SCOPE);
    await deployP1("api");

    expect(await deployStore.scopeInUse(SCOPE, "p1")).toBe(false);
  });

  it("is in use while a Draft of the Project names it", async () => {
    const draft = {
      _id: "jane/api",
      project: { _id: "p1" },
      scope: { id: SCOPE },
    };
    await mongo.deployDrafts.insertOne(draft);

    expect(await deployStore.scopeInUse(SCOPE, "p1")).toBe(true);
  });

  it("is released once nothing of the Project names it", async () => {
    await deployStore.claimScope(SCOPE, "p1");
    await deployP1("api", SCOPE);
    await deployP1("api");

    await releaseScopes("p1", { grace: 0 });

    expect(await deployStore.scopeHolder(SCOPE)).toBeUndefined();
  });

  it("keeps a claim made within the grace", async () => {
    await deployStore.claimScope(SCOPE, "p1");

    await releaseScopes("p1");

    expect(await deployStore.scopeHolder(SCOPE)).toBe("p1");
  });
});
