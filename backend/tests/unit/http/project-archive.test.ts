import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore, seedVersion } from "../../helpers/deploy-store";
import {
  HTTP_TEST_TIME,
  httpUserFixture,
  userToken,
} from "../../fixtures/http";
import { pipelineFixture } from "../../fixtures/pipeline";
import { beforeEach, describe, expect, it } from "vitest";

// Archived Projects (ADR 0042): owner-user owns the project, shared with
// "team-a" whose other member is member-user and whose viewer is viewer-user;
// admin-user is in no Team.
const ARCHIVE = {
  createdBy: { _id: "admin-user" },
  createdAt: new Date("2025-02-01T00:00:00.000Z"),
};
const LOCK = {
  createdBy: { _id: "admin-user" },
  createdAt: new Date("2025-02-01T00:00:00.000Z"),
};
const LOCKED_MESSAGE =
  "This project is locked: only an admin can archive or unarchive it";
const ARCHIVED_MESSAGE =
  "This project is archived: unarchive it to deploy it or publish a draft";
const UNCALLABLE_MESSAGE =
  "Deploy summarizer can't be called: its project is archived";

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  scenario = httpScenario();
  deployStore.clear();
  scenario.users.set("member-user", httpUserFixture("member-user"));
  scenario.users.set("viewer-user", httpUserFixture("viewer-user"));
  Object.assign(scenario.project, { team: { _id: "team-a" } });
  httpDoubles.teams.findOne.mockImplementation(
    async ({ _id, members, viewers }) =>
      _id === "team-a" &&
      (["owner-user", "member-user"].includes(members) ||
        viewers === "viewer-user")
        ? { _id }
        : null
  );
  httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
  context = await createHttpApp([
    () => import("api/projects"),
    () => import("api/deploys/launch-deploy"),
    () => import("api/me/list-deploys"),
  ]);
});

// the Deploy module reads Projects from its own store
function archived() {
  Object.assign(scenario.project, { archive: structuredClone(ARCHIVE) });
  deployStore.projects.set("project-http", {
    _id: "project-http",
    archive: structuredClone(ARCHIVE),
  });
}

function locked() {
  Object.assign(scenario.project, { lock: structuredClone(LOCK) });
}

function send(method: "put" | "delete", user: string) {
  return context.request[method]("/api/projects/project-http/archive").set(
    "user-token",
    userToken(user)
  );
}

function deploy(user: string) {
  return context.request
    .post("/api/projects/project-http/deploy")
    .set("user-token", userToken(user))
    .send({
      prefix: user,
      slug: "summarizer",
      whatIsChanged: "First version of the API",
    });
}

function seedDeploy() {
  const plain = {
    prefix: "owner-user",
    slug: "summarizer",
    deployedAt: "2025-06-01T00:00:00.000Z",
    project: {
      _id: "project-http",
      title: "Summarizer",
      createdBy: { _id: "owner-user" },
    },
    pipeline: pipelineFixture(),
  };
  const _id = seedVersion(plain);
  deployStore.live.set(
    "deploy:owner-user:summarizer",
    JSON.stringify({ ...plain, _id })
  );
}

function call() {
  return context.request
    .post("/api/owner-user/summarizer/launch")
    .set("user-token", userToken("other-user"))
    .send({ inputs: { enabled: true } });
}

describe("archiving a Project", () => {
  it.each(["owner-user", "member-user", "admin-user"])(
    "lets %s archive it",
    async (user) => {
      const response = await send("put", user);

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        createdBy: { _id: user },
        createdAt: HTTP_TEST_TIME.toISOString(),
      });
      expect(httpDoubles.projects.updateOne).toHaveBeenCalledExactlyOnceWith(
        { _id: "project-http", archive: { $exists: false } },
        {
          $set: {
            archive: { createdBy: { _id: user }, createdAt: HTTP_TEST_TIME },
          },
        }
      );
    }
  );

  it("keeps the first archive of an Archived Project", async () => {
    archived();

    const response = await send("put", "owner-user");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      createdBy: { _id: "admin-user" },
      createdAt: "2025-02-01T00:00:00.000Z",
    });
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it.each(["owner-user", "member-user", "admin-user"])(
    "lets %s unarchive it",
    async (user) => {
      archived();

      const response = await send("delete", user);

      expect(response.status).toBe(204);
      expect(httpDoubles.projects.updateOne).toHaveBeenCalledExactlyOnceWith(
        { _id: "project-http" },
        { $unset: { archive: "" } }
      );
    }
  );

  it.each([
    { method: "put", user: "viewer-user", status: 403 },
    { method: "delete", user: "viewer-user", status: 403 },
    { method: "put", user: "other-user", status: 404 },
    { method: "delete", user: "other-user", status: 404 },
  ] as const)(
    "answers $method by $user with $status",
    async ({ method, user, status }) => {
      const response = await send(method, user);

      expect(response.status).toBe(status);
      expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
    }
  );

  it.each([
    { method: "put", user: "owner-user" },
    { method: "delete", user: "owner-user" },
    { method: "put", user: "member-user" },
    { method: "delete", user: "member-user" },
  ] as const)(
    "refuses $method by $user on a locked Project",
    async ({ method, user }) => {
      locked();

      const response = await send(method, user);

      expect(response.status).toBe(403);
      expect(response.text).toBe(LOCKED_MESSAGE);
      expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
    }
  );

  it.each([
    { method: "put", status: 200 },
    { method: "delete", status: 204 },
  ] as const)(
    "lets an admin $method the archive of a locked Project",
    async ({ method, status }) => {
      locked();

      const response = await send(method, "admin-user");

      expect(response.status).toBe(status);
      expect(httpDoubles.projects.updateOne).toHaveBeenCalledOnce();
    }
  );

  it("rejects anonymous requests", async () => {
    const response = await context.request.put(
      "/api/projects/project-http/archive"
    );

    expect(response.status).toBe(401);
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it("names who archived it", async () => {
    archived();
    httpDoubles.usersCursor.toArray.mockResolvedValue([
      { _id: "admin-user", name: "Ada Admin" },
    ]);

    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken("owner-user"));

    expect(response.body.archive).toEqual({
      createdBy: { _id: "admin-user", name: "Ada Admin" },
      createdAt: "2025-02-01T00:00:00.000Z",
    });
  });
});

describe("what archiving switches off", () => {
  function effect(user: string) {
    return context.request
      .get("/api/projects/project-http/archive")
      .set("user-token", userToken(user));
  }

  it("counts the Project's Deploys", async () => {
    seedDeploy();

    const response = await effect("member-user");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ deploys: 1 });
  });

  it("counts none for a Project that was never deployed", async () => {
    const response = await effect("owner-user");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ deploys: 0 });
  });

  it("is refused as archiving is", async () => {
    const viewer = await effect("viewer-user");
    const stranger = await effect("other-user");
    locked();
    const owner = await effect("owner-user");

    expect(viewer.status).toBe(403);
    expect(stranger.status).toBe(404);
    expect(owner.status).toBe(403);
    expect(owner.text).toBe(LOCKED_MESSAGE);
  });
});

describe("deleting an Archived Project", () => {
  function remove() {
    return context.request
      .delete("/api/projects/project-http")
      .set("user-token", userToken("owner-user"));
  }

  it("is refused while it has Deploys, which would answer again", async () => {
    seedDeploy();
    archived();

    const response = await remove();

    expect(response.status).toBe(409);
    expect(response.text).toContain("archived and still has deploys");
    expect(httpDoubles.projects.deleteOne).not.toHaveBeenCalled();
  });

  it("deletes one without Deploys", async () => {
    archived();

    const response = await remove();

    expect(response.status).toBe(204);
    expect(httpDoubles.projects.deleteOne).toHaveBeenCalledExactlyOnceWith({
      _id: "project-http",
    });
  });

  it("deletes a Project with Deploys that is not archived", async () => {
    seedDeploy();

    const response = await remove();

    expect(response.status).toBe(204);
  });
});

describe("an Archived Project's Deploys", () => {
  it.each(["owner-user", "admin-user"])(
    "refuses a deploy by %s",
    async (user) => {
      archived();

      const response = await deploy(user);

      expect(response.status).toBe(403);
      expect(response.text).toBe(ARCHIVED_MESSAGE);
      expect(deployStore.stored.size).toBe(0);
      expect(deployStore.live.size).toBe(0);
    }
  );

  it("answers a call with 403, starting nothing", async () => {
    seedDeploy();
    archived();

    const response = await call();

    expect(response.status).toBe(403);
    expect(response.text).toBe(UNCALLABLE_MESSAGE);
    expect(httpDoubles.launches.insertOne).not.toHaveBeenCalled();
  });

  it("answers calls again once unarchived", async () => {
    seedDeploy();
    deployStore.projects.set("project-http", { _id: "project-http" });

    const response = await call();

    expect(response.status).toBe(200);
    expect(httpDoubles.launches.insertOne).toHaveBeenCalledOnce();
  });

  it.each([
    { state: "archived", archive: ARCHIVE, slugs: [] },
    { state: "not archived", archive: undefined, slugs: ["summarizer"] },
  ])(
    "are offered to a Node as $slugs when the Project is $state",
    async ({ archive, slugs }) => {
      seedDeploy();
      deployStore.projects.set("project-http", {
        _id: "project-http",
        archive,
      });
      httpDoubles.projectsCursor.toArray.mockResolvedValue([
        { _id: "project-http" },
      ]);

      const response = await context.request
        .get("/api/me/deploys")
        .set("user-token", userToken("owner-user"));

      expect(response.status).toBe(200);
      expect(response.body.map(({ slug }: { slug: string }) => slug)).toEqual(
        slugs
      );
    }
  );
});
