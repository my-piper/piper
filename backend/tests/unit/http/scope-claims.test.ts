import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore, seedVersion } from "../../helpers/deploy-store";
import { httpUserFixture, userToken } from "../../fixtures/http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A scope id belongs to the first Project that deploys or drafts with it
// (#1051, ADR 0033): owner-user owns project-http, shared with "team-a"
// whose other member is member-user; project-2 is another Project.
const TAKEN = "This scope ID is used by another Project";
const SCOPE = { id: "shared_scope", activated: true, maxConcurrent: 2 };
const OTHER_SCOPE = { id: "other_scope", activated: false, maxConcurrent: 1 };

// a fresh claim is kept from release for a minute (SCOPE_CLAIM_GRACE_MS)
const GRACE_MS = 60_000;

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
  scenario = httpScenario();
  deployStore.clear();
  scenario.users.set("member-user", httpUserFixture("member-user"));
  Object.assign(scenario.project, { team: { _id: "team-a" } });
  httpDoubles.teams.findOne.mockImplementation(async ({ _id, members }) =>
    _id === "team-a" && ["owner-user", "member-user"].includes(members)
      ? { _id }
      : null
  );
  context = await createHttpApp([
    () => import("api/projects/deploy-project"),
    () => import("api/projects/drafts"),
    () => import("api/deploys/remove-deploy"),
    () => import("api/projects/deploys"),
  ]);
});

// deploys under the user's own prefix, which anyone may claim
afterEach(() => {
  vi.useRealTimers();
});

// moves past the grace of every claim made so far
function later() {
  vi.setSystemTime(Date.now() + GRACE_MS + 1);
}

function deploy(scope?: object, user = "owner-user", slug = "notes") {
  return context.request
    .post("/api/projects/project-http/deploy")
    .set("user-token", userToken(user))
    .send({
      prefix: user,
      slug,
      whatIsChanged: "First version of the API",
      scope,
    });
}

function draft(scope?: object, user = "owner-user", slug = "notes") {
  return context.request
    .post("/api/projects/project-http/drafts")
    .set("user-token", userToken(user))
    .send({
      prefix: "owner-user",
      slug,
      whatIsChanged: "Shorter summaries",
      scope,
    });
}

describe("claiming a scope id", () => {
  it("claims it for the Project on its first deploy", async () => {
    const response = await deploy(SCOPE);

    expect(response.status).toBe(204);
    expect([...deployStore.scopeClaims]).toEqual([
      ["shared_scope", "project-http"],
    ]);
  });

  it("claims one that isn't activated", async () => {
    const response = await deploy(OTHER_SCOPE);

    expect(response.status).toBe(204);
    expect(deployStore.scopeClaims.get("other_scope")).toBe("project-http");
  });

  it("claims it for the Project on a Draft", async () => {
    const response = await draft(SCOPE);

    expect(response.status).toBe(200);
    expect(deployStore.scopeClaims.get("shared_scope")).toBe("project-http");
  });

  it("claims nothing for a Deploy without a scope", async () => {
    const response = await deploy();

    expect(response.status).toBe(204);
    expect(deployStore.scopeClaims.size).toBe(0);
  });

  it("lets a Team member deploy another address with the Project's id", async () => {
    await deploy(SCOPE);

    const response = await deploy(SCOPE, "member-user", "summaries");

    expect(response.status).toBe(204);
    expect(deployStore.scopeClaims.get("shared_scope")).toBe("project-http");
  });

  it("answers 409 to a deploy with another Project's id and writes nothing", async () => {
    deployStore.scopeClaims.set("shared_scope", "project-2");

    const response = await deploy(SCOPE);

    expect(response.status).toBe(409);
    expect(response.text).toBe(TAKEN);
    expect(deployStore.stored.size).toBe(0);
    expect(deployStore.scopeClaims.get("shared_scope")).toBe("project-2");
  });

  it("answers 409 to a Draft with another Project's id", async () => {
    deployStore.scopeClaims.set("shared_scope", "project-2");

    const response = await draft(SCOPE);

    expect(response.status).toBe(409);
    expect(response.text).toBe(TAKEN);
    expect(deployStore.drafts.size).toBe(0);
  });

  it("lets an admin use another Project's id without taking it over", async () => {
    deployStore.scopeClaims.set("shared_scope", "project-2");

    const response = await deploy(SCOPE, "admin-user");

    expect(response.status).toBe(204);
    expect(deployStore.scopeClaims.get("shared_scope")).toBe("project-2");
  });

  it("releases the id claimed for a deploy that failed", async () => {
    seedVersion({
      prefix: "owner-user",
      slug: "notes",
      project: { _id: "project-2" },
    });

    const response = await deploy(SCOPE);

    expect(response.status).toBe(409);
    expect(deployStore.scopeClaims.size).toBe(0);
  });
});

describe("releasing a scope id", () => {
  it("keeps an id claimed within the last minute", async () => {
    await deploy(SCOPE);

    await deploy();

    expect(deployStore.scopeClaims.get("shared_scope")).toBe("project-http");
  });

  it("releases the old id when the Project redeploys with another one", async () => {
    await deploy(SCOPE);
    later();

    await deploy(OTHER_SCOPE);

    expect([...deployStore.scopeClaims]).toEqual([
      ["other_scope", "project-http"],
    ]);
  });

  it("releases the id when the Project redeploys without a scope", async () => {
    await deploy(SCOPE);
    later();

    await deploy();

    expect(deployStore.scopeClaims.size).toBe(0);
  });

  it("keeps the id while another address of the Project still uses it", async () => {
    await deploy(SCOPE, "owner-user", "summaries");
    await deploy(SCOPE);

    await deploy(OTHER_SCOPE);

    expect(deployStore.scopeClaims.get("shared_scope")).toBe("project-http");
  });

  it("keeps the id while a Draft of the Project uses it", async () => {
    await deploy(SCOPE);
    await draft(SCOPE);

    await deploy();

    expect(deployStore.scopeClaims.get("shared_scope")).toBe("project-http");
  });

  it("releases the id of a discarded Draft", async () => {
    await draft(SCOPE);
    later();

    const response = await context.request
      .delete("/api/projects/project-http/drafts/owner-user/notes")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(204);
    expect(deployStore.scopeClaims.size).toBe(0);
  });

  it("keeps the id of a published Draft and releases the one it replaced", async () => {
    await deploy(SCOPE);
    await draft(OTHER_SCOPE);
    later();
    const { draftedAt } = deployStore.drafts.get("owner-user/notes");

    const response = await context.request
      .post("/api/projects/project-http/drafts/owner-user/notes/publish")
      .set("user-token", userToken("owner-user"))
      .send({ draftedAt: new Date(draftedAt as string).toISOString() });

    expect(response.status).toBe(204);
    expect([...deployStore.scopeClaims]).toEqual([
      ["other_scope", "project-http"],
    ]);
  });

  it("releases the id when the Deploy is removed", async () => {
    await deploy(SCOPE);
    later();

    const response = await context.request
      .delete("/api/deploys/owner-user/notes")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(204);
    expect(deployStore.scopeClaims.size).toBe(0);
  });
});

describe("making an older version current", () => {
  function rollBack(version: string) {
    return context.request
      .post(`/api/projects/project-http/deploys/${version}/current`)
      .set("user-token", userToken("owner-user"));
  }

  function firstVersion() {
    return deployStore.versionsAt("owner-user/notes")[0]._id as string;
  }

  it("claims its id again and releases the one it replaces", async () => {
    await deploy(SCOPE);
    later();
    await deploy(OTHER_SCOPE);
    later();

    const response = await rollBack(firstVersion());

    expect(response.status).toBe(204);
    expect([...deployStore.scopeClaims]).toEqual([
      ["shared_scope", "project-http"],
    ]);
  });

  it("answers 409 when another Project claimed its id since", async () => {
    await deploy(SCOPE);
    later();
    await deploy(OTHER_SCOPE);
    deployStore.scopeClaims.set("shared_scope", "project-2");

    const response = await rollBack(firstVersion());

    expect(response.status).toBe(409);
    expect(response.text).toBe(TAKEN);
    expect(deployStore.currentAt("owner-user/notes")).toMatchObject({
      scope: OTHER_SCOPE,
    });
  });
});

describe("claims of writes under way", () => {
  it("dates a held claim again when the Project uses it", async () => {
    await deploy(SCOPE);
    const first = deployStore.scopeClaimedAt.get("shared_scope");
    later();

    await draft(SCOPE);

    expect(deployStore.scopeClaimedAt.get("shared_scope") > first).toBe(true);
  });

  it("keeps the Project's other fresh claims when a write fails", async () => {
    deployStore.scopeClaims.set("shared_scope", "project-http");
    deployStore.scopeClaimedAt.set("shared_scope", new Date());
    seedVersion({
      prefix: "owner-user",
      slug: "notes",
      project: { _id: "project-2" },
    });

    const response = await deploy(OTHER_SCOPE);

    expect(response.status).toBe(409);
    expect([...deployStore.scopeClaims]).toEqual([
      ["shared_scope", "project-http"],
    ]);
  });

  it("keeps a claim the Project held when its write fails", async () => {
    await deploy(SCOPE, "owner-user", "summaries");
    await deploy(OTHER_SCOPE, "owner-user", "summaries");
    later();
    seedVersion({
      prefix: "owner-user",
      slug: "notes",
      project: { _id: "project-2" },
    });

    const response = await deploy(OTHER_SCOPE);

    expect(response.status).toBe(409);
    expect(deployStore.scopeClaims.get("other_scope")).toBe("project-http");
  });

  it("answers 409 to publishing a Draft whose id another Project claimed", async () => {
    deployStore.drafts.set("owner-user/notes", {
      _id: "owner-user/notes",
      prefix: "owner-user",
      slug: "notes",
      whatIsChanged: "Saved before scope ids were claimed",
      draftedAt: "2026-11-01T00:00:00.000Z",
      scope: SCOPE,
      project: { _id: "project-http", title: "Project" },
    });
    deployStore.scopeClaims.set("shared_scope", "project-2");

    const response = await context.request
      .post("/api/projects/project-http/drafts/owner-user/notes/publish")
      .set("user-token", userToken("owner-user"))
      .send({ draftedAt: "2026-11-01T00:00:00.000Z" });

    expect(response.status).toBe(409);
    expect(response.text).toBe(TAKEN);
    expect(deployStore.stored.size).toBe(0);
    expect(deployStore.drafts.has("owner-user/notes")).toBe(true);
  });

  it("releases a deleted Project's fresh claims at once", async () => {
    await draft(SCOPE);
    const { discardProjectDrafts } = await import("packages/deploy/drafts");

    await discardProjectDrafts("project-http");

    expect(deployStore.scopeClaims.size).toBe(0);
  });
});
