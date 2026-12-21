import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore } from "../../helpers/deploy-store";
import {
  ScopeClaimDocument,
  storeScopeClaims,
} from "../../helpers/scope-claims";
import {
  httpProjectFixture,
  httpUserFixture,
  userToken,
} from "../../fixtures/http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A scope id belongs to the first Project that saves it (ADR 0033, ADR
// 0034): owner-user owns project-http, shared with "team-a" whose other
// member is member-user; other-user owns project-2.
const TAKEN = "This scope ID is used by another Project";

// a fresh claim is kept from release for a minute (SCOPE_CLAIM_GRACE_MS)
const GRACE_MS = 60_000;

type StoredProject = ReturnType<typeof httpProjectFixture> & {
  scope?: { id: string; maxConcurrent: number };
};

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;
let projects: Map<string, StoredProject>;
let scopeClaims: Map<string, ScopeClaimDocument>;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
  scenario = httpScenario();
  scopeClaims = storeScopeClaims();
  deployStore.clear();
  scenario.users.set("member-user", httpUserFixture("member-user"));
  Object.assign(scenario.project, { team: { _id: "team-a" } });
  httpDoubles.teams.findOne.mockImplementation(async ({ _id, members }) =>
    _id === "team-a" && ["owner-user", "member-user"].includes(members)
      ? { _id }
      : null
  );
  projects = new Map<string, StoredProject>([
    ["project-http", scenario.project],
    [
      "project-2",
      {
        ...httpProjectFixture(),
        _id: "project-2",
        title: "Other project",
        createdBy: { _id: "other-user" },
      },
    ],
  ]);
  storeProjects();
  context = await createHttpApp([() => import("api/projects")]);
});

afterEach(() => {
  vi.useRealTimers();
});

// The `projects` collection in memory, for the filters the scope store and
// the Project's access check send.
function storeProjects() {
  const matches = (project: StoredProject, query: Record<string, unknown>) =>
    Object.entries(query).every(([field, value]) => {
      const stored = field === "scope.id" ? project.scope?.id : project._id;
      return typeof value === "object" && value !== null && "$ne" in value
        ? stored !== value.$ne
        : stored === value;
    });
  httpDoubles.projects.findOne.mockImplementation(async (query) => {
    const found = [...projects.values()].find((project) =>
      matches(project, query)
    );
    return found ? structuredClone(found) : null;
  });
  httpDoubles.projects.updateOne.mockImplementation(
    async ({ _id }, { $set, $unset }) => {
      const project = projects.get(_id);
      if (project) {
        Object.assign(project, $set);
        if ($unset) delete project.scope;
      }
      return { matchedCount: project ? 1 : 0 };
    }
  );
  httpDoubles.projects.deleteOne.mockImplementation(async ({ _id }) => ({
    deletedCount: projects.delete(_id) ? 1 : 0,
  }));
}

// moves past the grace of every claim made so far
function later() {
  vi.setSystemTime(Date.now() + GRACE_MS + 1);
}

function save(
  id: string | null,
  user = "owner-user",
  project = "project-http"
) {
  return context.request
    .post(`/api/projects/${project}/scope`)
    .set("user-token", userToken(user))
    .send({ scope: id ? { id, maxConcurrent: 2 } : null });
}

function holder(scope: string) {
  return scopeClaims.get(scope)?.project;
}

describe("claiming a scope id", () => {
  it("claims it for the Project on its first save", async () => {
    const response = await save("shared_scope");

    expect(response.status).toBe(200);
    expect(holder("shared_scope")).toBe("project-http");
  });

  it("lets a Team member save the Project's id again", async () => {
    await save("shared_scope");

    const response = await save("shared_scope", "member-user");

    expect(response.status).toBe(200);
    expect(holder("shared_scope")).toBe("project-http");
  });

  it("answers 409 to another Project's id and writes nothing", async () => {
    await save("shared_scope", "other-user", "project-2");

    const response = await save("shared_scope");

    expect(response.status).toBe(409);
    expect(response.text).toContain(TAKEN);
    expect(projects.get("project-http")?.scope).toBeUndefined();
    expect(holder("shared_scope")).toBe("project-2");
  });

  it("lets an admin use another Project's id without taking it over", async () => {
    await save("shared_scope", "other-user", "project-2");

    const response = await save("shared_scope", "admin-user");

    expect(response.status).toBe(200);
    expect(projects.get("project-http")?.scope?.id).toBe("shared_scope");
    expect(holder("shared_scope")).toBe("project-2");
  });

  it("takes over a stale claim of a Project that no longer has the id", async () => {
    scopeClaims.set("shared_scope", {
      _id: "shared_scope",
      project: "project-2",
      claimedAt: new Date(),
    });
    later();

    const response = await save("shared_scope");

    expect(response.status).toBe(200);
    expect(holder("shared_scope")).toBe("project-http");
  });

  it("keeps a fresh claim of a Project whose save is under way", async () => {
    scopeClaims.set("shared_scope", {
      _id: "shared_scope",
      project: "project-2",
      claimedAt: new Date(),
    });

    const response = await save("shared_scope");

    expect(response.status).toBe(409);
    expect(holder("shared_scope")).toBe("project-2");
  });

  it("releases the id claimed for a save that failed", async () => {
    httpDoubles.projects.updateOne.mockRejectedValueOnce(new Error("down"));

    const response = await save("shared_scope");

    expect(response.status).toBe(500);
    expect(holder("shared_scope")).toBeUndefined();
  });
});

describe("releasing a scope id", () => {
  it("releases the old id when the Project saves another one", async () => {
    await save("shared_scope");
    later();

    await save("other_scope");

    expect(holder("shared_scope")).toBeUndefined();
    expect(holder("other_scope")).toBe("project-http");
  });

  it("releases the id when the Project clears its Scope", async () => {
    await save("shared_scope");
    later();

    await save(null);

    expect(holder("shared_scope")).toBeUndefined();
  });

  it("keeps an id claimed within the last minute", async () => {
    await save("shared_scope");

    await save(null);

    expect(holder("shared_scope")).toBe("project-http");
  });

  it("releases a deleted Project's fresh claims at once and drops its copy", async () => {
    await save("shared_scope");

    const response = await context.request
      .delete("/api/projects/project-http")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(204);
    expect(holder("shared_scope")).toBeUndefined();
    expect(httpDoubles.redis.del).toHaveBeenCalledWith(
      "project:project-http:scope"
    );
  });

  it("passes the claim to a Project an admin shared the id with", async () => {
    await save("shared_scope", "other-user", "project-2");
    await save("shared_scope", "admin-user");
    later();

    await save(null, "other-user", "project-2");

    expect(holder("shared_scope")).toBe("project-http");
  });
});
