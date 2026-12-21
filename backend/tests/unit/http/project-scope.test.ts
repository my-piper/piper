import { httpDoubles, liveState } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore } from "../../helpers/deploy-store";
import { storeScopeClaims } from "../../helpers/scope-claims";
import { httpUserFixture, userToken } from "../../fixtures/http";
import { launchFixture } from "../../fixtures/launch";
import { RunScope } from "models/run-scope";
import { beforeEach, describe, expect, it } from "vitest";

// A Project's concurrency Scope (ADR 0034): owner-user owns project-http,
// shared with "team-a" whose other member is member-user; stranger-user is in
// no Team.
const SCOPE = "/api/projects/project-http/scope";
const KEY = "project:project-http:scope";
const LOCK = {
  createdBy: { _id: "admin-user" },
  createdAt: new Date("2025-02-01T00:00:00.000Z"),
};

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  scenario = httpScenario();
  storeScopeClaims();
  deployStore.clear();
  scenario.users.set("member-user", httpUserFixture("member-user"));
  scenario.users.set("stranger-user", httpUserFixture("stranger-user"));
  Object.assign(scenario.project, { team: { _id: "team-a" } });
  httpDoubles.teams.findOne.mockImplementation(async ({ _id, members }) =>
    _id === "team-a" && ["owner-user", "member-user"].includes(members)
      ? { _id }
      : null
  );
  httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
  sharedBy([]);
  context = await createHttpApp([() => import("api/projects")]);
});

// the other Projects that have a Scope with the asked id; the scenario's
// Project answers every other lookup
function sharedBy(others: string[]) {
  httpDoubles.projects.findOne.mockImplementation(async (query) =>
    "scope.id" in query
      ? others.length
        ? { _id: others[0] }
        : null
      : structuredClone(scenario.project)
  );
}

function save(scope: object | null, user = "owner-user") {
  return context.request
    .post(SCOPE)
    .set("user-token", userToken(user))
    .send({ scope });
}

// launches queued in a scope, launched with this limit
async function queued(scope: string, ids: string[], maxConcurrent = 1) {
  for (const id of ids) {
    const launch = launchFixture();
    launch._id = id;
    launch.scope = new RunScope({ id: scope, activated: true, maxConcurrent });
    await liveState.create(launch, []);
  }
}

describe("saving a Project's Scope", () => {
  it("stores it with its Redis copy and answers it", async () => {
    const response = await save({ id: "scope_api", maxConcurrent: 3 });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      scope: { id: "scope_api", maxConcurrent: 3 },
    });
    expect(httpDoubles.projects.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "project-http" },
      {
        $set: expect.objectContaining({
          scope: { id: "scope_api", maxConcurrent: 3 },
        }),
      }
    );
    expect(httpDoubles.redis.set).toHaveBeenCalledExactlyOnceWith(
      KEY,
      JSON.stringify({ id: "scope_api", maxConcurrent: 3 })
    );
  });

  it("clears it with null", async () => {
    const response = await save(null);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ scope: null });
    expect(httpDoubles.projects.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "project-http" },
      { $unset: { scope: "" }, $set: expect.any(Object) }
    );
    expect(httpDoubles.redis.set).toHaveBeenCalledExactlyOnceWith(KEY, "none");
  });

  it.each([
    { name: "a limit below 1", scope: { id: "scope_api", maxConcurrent: 0 } },
    {
      name: "a fractional limit",
      scope: { id: "scope_api", maxConcurrent: 1.5 },
    },
    {
      name: "an id with a hyphen",
      scope: { id: "scope-api", maxConcurrent: 2 },
    },
    { name: "a short id", scope: { id: "api", maxConcurrent: 2 } },
  ])("refuses $name", async ({ scope }) => {
    const response = await save(scope);

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it("drops the Redis copy when writing it fails, so the next read rebuilds it", async () => {
    httpDoubles.redis.set.mockRejectedValueOnce(new Error("redis down"));

    const response = await save({ id: "scope_api", maxConcurrent: 3 });

    expect(response.status).toBe(500);
    expect(httpDoubles.redis.del).toHaveBeenCalledWith(KEY);
  });

  it("refuses a body without a scope rather than clearing it", async () => {
    const response = await context.request
      .post(SCOPE)
      .set("user-token", userToken("owner-user"))
      .send({});

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it("lets a Team member save it", async () => {
    const response = await save(
      { id: "scope_api", maxConcurrent: 3 },
      "member-user"
    );

    expect(response.status).toBe(200);
  });

  it("hides the Project from a user outside its Team", async () => {
    const response = await save(
      { id: "scope_api", maxConcurrent: 3 },
      "stranger-user"
    );

    expect(response.status).toBe(404);
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it("refuses a member on a locked Project, but not an admin", async () => {
    Object.assign(scenario.project, { lock: structuredClone(LOCK) });

    const member = await save(
      { id: "scope_api", maxConcurrent: 3 },
      "member-user"
    );
    const admin = await save(
      { id: "scope_api", maxConcurrent: 3 },
      "admin-user"
    );

    expect(member.status).toBe(403);
    expect(admin.status).toBe(200);
  });
});

describe("a saved Scope", () => {
  it("takes the new limit at once and wakes the launches a raise lets in", async () => {
    await queued("scope_api", ["a", "b", "c"]);

    await save({ id: "scope_api", maxConcurrent: 2 });

    expect(await liveState.scopeLimit("scope_api")).toBe(2);
    expect(await liveState.takeWake("b")).toBe(true);
    expect(await liveState.takeWake("c")).toBe(false);
  });

  it("lowers the limit without waking anyone", async () => {
    await queued("scope_api", ["a", "b", "c"], 3);

    await save({ id: "scope_api", maxConcurrent: 1 });

    expect(await liveState.scopeLimit("scope_api")).toBe(1);
    expect(httpDoubles.runJob).not.toHaveBeenCalled();
  });

  it("makes the Scope the Project leaves unlimited, so its launches start", async () => {
    Object.assign(scenario.project, {
      scope: { id: "scope_old", maxConcurrent: 1 },
    });
    await queued("scope_old", ["a", "b"]);

    await save(null);

    expect(await liveState.scopeLimit("scope_old")).toBe(0);
    expect(await liveState.takeWake("b")).toBe(true);
  });

  it("keeps the limit of a Scope the Project leaves while another Project has it", async () => {
    Object.assign(scenario.project, {
      scope: { id: "scope_old", maxConcurrent: 1 },
    });
    sharedBy(["project-other"]);
    await queued("scope_old", ["a", "b"]);

    await save(null);

    expect(await liveState.scopeLimit("scope_old")).toBe(1);
    expect(await liveState.takeWake("b")).toBe(false);
  });

  it("sets no limit for a Scope that has no launch", async () => {
    await save({ id: "scope_api", maxConcurrent: 2 });

    expect(await liveState.scopeLimit("scope_api")).toBeNull();
  });
});
