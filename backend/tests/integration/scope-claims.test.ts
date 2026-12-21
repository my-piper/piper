import "./runtime";
import mongo from "app/mongo";
import redis from "app/redis";
import { ConflictError } from "types/errors";
import { User } from "models/user";
import { releaseScopes, usingScope } from "packages/projects/scope-claims";
import {
  claimScopeId,
  projectScopeIds,
  scopeIdHolder,
  scopeIdInUse,
} from "packages/projects/scope-store";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

// Scope ids claimed by a Project (ADR 0033, ADR 0034) on real Mongo: p1 and
// p2 are two Projects.
const SCOPE = "shared_scope";
const JANE = new User({ _id: "jane" });

async function clear() {
  await mongo.projects.deleteMany({ _id: { $in: ["p1", "p2"] } });
  await mongo.scopeClaims.deleteMany({});
  await redis.flushDb();
}

beforeEach(async () => {
  await clear();
  await mongo.projects.insertMany([
    { _id: "p1", title: "P1" },
    { _id: "p2", title: "P2" },
  ] as never);
});

afterAll(clear);

function withScope(project: string, scope: string | null) {
  return mongo.projects.updateOne(
    { _id: project },
    scope
      ? { $set: { scope: { id: scope, maxConcurrent: 1 } } }
      : { $unset: { scope: "" } }
  );
}

describe("claiming a scope id in Mongo", () => {
  it("keeps the first Project's claim and refuses another one", async () => {
    await claimScopeId(SCOPE, "p1");

    const again = claimScopeId(SCOPE, "p1");
    const other = claimScopeId(SCOPE, "p2");

    await expect(again).resolves.toBeInstanceOf(Date);
    await expect(other).rejects.toBeInstanceOf(ConflictError);
    expect(await scopeIdHolder(SCOPE)).toBe("p1");
  });

  it("lets only one of two first claims win", async () => {
    const results = await Promise.allSettled([
      claimScopeId(SCOPE, "p1"),
      claimScopeId(SCOPE, "p2"),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("lists the scope ids a Project holds", async () => {
    await claimScopeId("scope_one", "p1");
    await claimScopeId("scope_two", "p1");
    await claimScopeId("scope_other", "p2");

    expect((await projectScopeIds("p1")).sort()).toEqual([
      "scope_one",
      "scope_two",
    ]);
  });
});

describe("a scope id in use", () => {
  it("is in use while the Project's saved Scope has it", async () => {
    await withScope("p1", SCOPE);

    expect(await scopeIdInUse(SCOPE, "p1")).toBe(true);
    expect(await scopeIdInUse(SCOPE, "p2")).toBe(false);
  });

  it("is claimed by a save and released once the Project drops it", async () => {
    await usingScope(JANE, "p1", SCOPE, () => withScope("p1", SCOPE));
    const claimed = await scopeIdHolder(SCOPE);
    await withScope("p1", null);

    await releaseScopes("p1", { grace: 0 });

    expect(claimed).toBe("p1");
    expect(await scopeIdHolder(SCOPE)).toBeUndefined();
  });

  it("passes a released claim to a Project that still has the id", async () => {
    await claimScopeId(SCOPE, "p1");
    await withScope("p2", SCOPE);

    await releaseScopes("p1", { grace: 0 });

    expect(await scopeIdHolder(SCOPE)).toBe("p2");
  });

  it("keeps a claim made within the grace", async () => {
    await claimScopeId(SCOPE, "p1");

    await releaseScopes("p1");

    expect(await scopeIdHolder(SCOPE)).toBe("p1");
  });
});
