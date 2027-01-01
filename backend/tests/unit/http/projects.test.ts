import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { testRunStore } from "../../helpers/test-run-store";
import { HTTP_TEST_TIME, userToken } from "../../fixtures/http";
import { pipelineFixture, launchRequestFixture } from "../../fixtures/pipeline";
import { toInstance, toPlain } from "utils/transform";
import { diff } from "jsondiffpatch/with-text-diffs";
import { Environment } from "models/environment";
import { MongoServerError } from "mongodb";
import { decrypt, encrypt } from "packages/environment/crypt-environment";
import { beforeEach, describe, expect, it, vi } from "vitest";

let scenario: ReturnType<typeof httpScenario>;

const testRun = {
  _id: "test-run",
  project: "project-http",
  target: "canvas",
  status: "passed",
};

// The filter of the projects a user may open (packages/access/projects.ts).
function accessible(user: string, teams: string[] = []) {
  return {
    $or: [{ "createdBy._id": user }, { "team._id": { $in: teams } }],
  };
}
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  scenario = httpScenario();
  context = await createHttpApp([
    () => import("api/projects/list"),
    () => import("api/projects/tags/list-available-tags"),
    () => import("api/projects/groups/list-groups"),
    () => import("api/projects/groups/list-group-counts"),
    () => import("api/projects/groups/rename-group"),
    () => import("api/projects/get-project"),
    () => import("api/projects/add-project"),
    () => import("api/projects/update-project-settings"),
    () => import("api/projects/delete-project"),
    () => import("api/projects/patch-project"),
  ]);
});

describe("project read and serialization contracts", () => {
  it("serializes model maps/dates, masks environment strings, and drops unexposed fields", async () => {
    Object.assign(scenario.project, {
      internal: "private",
      environment: {
        scope: { key: "pipeline" },
        variables: { secret: "ciphertext", enabled: false, count: 0 },
      },
    });

    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.createdAt).toBe("2025-01-01T00:00:00.000Z");
    expect(response.body.pipeline).toEqual(pipelineFixture());
    expect(response.body.launchRequest).toEqual(launchRequestFixture());
    expect(response.body.environment.variables).toEqual({
      secret: "[encrypted]",
      enabled: false,
      count: 0,
    });
    expect(response.body).not.toHaveProperty("internal");
    expect(httpDoubles.projects.findOne).toHaveBeenCalledExactlyOnceWith({
      _id: "project-http",
    });
  });

  it.each(["owner-user", "admin-user"])(
    "lets %s read a project",
    async (user) => {
      const response = await context.request
        .get("/api/projects/project-http")
        .set("user-token", userToken(user));

      expect(response.status).toBe(200);
      expect(response.body.pipeline).toEqual(pipelineFixture());
    }
  );

  it.each(["other-user", "editor-user"])(
    "hides a project from %s as not found",
    async (user) => {
      const response = await context.request
        .get("/api/projects/project-http")
        .set("user-token", userToken(user));

      expect(response.status).toBe(404);
      expect(response.text).toBe("Not found");
    }
  );

  it("hides a project still stored with the dropped public visibility", async () => {
    Object.assign(scenario.project, { visibility: "public" });

    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(404);
  });

  it("rejects an anonymous read before accessing project storage", async () => {
    const response = await context.request.get("/api/projects/project-http");

    expect(response.status).toBe(401);
    expect(response.text).toBe("You aren't logged");
    expect(httpDoubles.projects.findOne).not.toHaveBeenCalled();
  });

  it("returns 404 for a missing project", async () => {
    httpDoubles.projects.findOne.mockResolvedValue(null);

    const response = await context.request
      .get("/api/projects/missing")
      .set("user-token", userToken());

    expect(response.status).toBe(404);
    expect(response.text).toBe("Not found");
  });
});

describe("project creation and validation", () => {
  it("assigns ownership and returns summary fields", async () => {
    const body = {
      title: "New project",
      pipeline: pipelineFixture(),
      launchRequest: launchRequestFixture(),
      _id: "client-id",
      createdBy: { _id: "other-user" },
    };
    let persisted: object;
    // MongoDB consumes this document before the route trims the response object.
    httpDoubles.projects.insertOne.mockImplementation(async (document) => {
      persisted = structuredClone(document);
    });

    const response = await context.request
      .post("/api/projects")
      .set("user-token", userToken())
      .send(body);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      _id: "http-generated-id",
      title: "New project",
      createdBy: { _id: "owner-user" },
      createdAt: HTTP_TEST_TIME.toISOString(),
      access: { transfer: true, remove: true, locked: false },
    });
    expect(response.body).not.toHaveProperty("pipeline");
    expect(response.body).not.toHaveProperty("launchRequest");
    expect(persisted).not.toHaveProperty("access");
    expect(httpDoubles.projects.insertOne).toHaveBeenCalledOnce();
    expect(persisted).toEqual(
      expect.objectContaining({
        pipeline: pipelineFixture(),
        launchRequest: launchRequestFixture(),
        createdBy: { _id: "owner-user" },
        createdAt: HTTP_TEST_TIME,
      })
    );
  });

  it("copies pipeline tags to the project", async () => {
    const pipeline = { ...pipelineFixture(), tags: ["image", "video"] };

    const response = await context.request
      .post("/api/projects")
      .set("user-token", userToken())
      .send({ title: "Tagged", pipeline });

    expect(response.status).toBe(200);
    expect(response.body.tags).toEqual(["image", "video"]);
    expect(httpDoubles.projects.insertOne.mock.calls[0][0].tags).toEqual([
      "image",
      "video",
    ]);
  });

  it("rejects an invalid nested pipeline using the production validator", async () => {
    const pipeline = pipelineFixture();
    pipeline.inputs.enabled.type = "unknown";

    const response = await context.request
      .post("/api/projects")
      .set("user-token", userToken())
      .send({ title: "Invalid", pipeline });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Project schema invalid");
    expect(response.body.details.length).toBeGreaterThan(0);
    expect(httpDoubles.projects.insertOne).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON before inserting a project", async () => {
    const response = await context.request
      .post("/api/projects")
      .set("user-token", userToken())
      .set("Content-Type", "application/json")
      .send('{"title":');

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.insertOne).not.toHaveBeenCalled();
  });

  it("rejects anonymous project creation", async () => {
    const response = await context.request
      .post("/api/projects")
      .send({ title: "Project" });

    expect(response.status).toBe(401);
    expect(httpDoubles.projects.insertOne).not.toHaveBeenCalled();
  });
});

describe("project ownership and admin permissions", () => {
  it.each(["owner-user", "admin-user"])(
    "allows %s to delete a project",
    async (user) => {
      const response = await context.request
        .delete("/api/projects/project-http")
        .set("user-token", userToken(user));

      expect(response.status).toBe(204);
      expect(response.text).toBe("");
      expect(httpDoubles.projects.deleteOne).toHaveBeenCalledExactlyOnceWith({
        _id: "project-http",
      });
    }
  );

  it("discards the Deploy Drafts of a deleted project (ADR 0021)", async () => {
    const response = await context.request
      .delete("/api/projects/project-http")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(204);
    expect(httpDoubles.deployDrafts.deleteMany).toHaveBeenCalledExactlyOnceWith(
      { "project._id": "project-http" }
    );
    expect(httpDoubles.deploys.deleteOne).not.toHaveBeenCalled();
    // Drafts first: a failed cleanup leaves the Project to delete again
    expect(
      httpDoubles.deployDrafts.deleteMany.mock.invocationCallOrder[0]
    ).toBeLessThan(httpDoubles.projects.deleteOne.mock.invocationCallOrder[0]);
  });

  it("deletes the comments of a deleted project", async () => {
    const response = await context.request
      .delete("/api/projects/project-http")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(204);
    expect(
      httpDoubles.projectComments.deleteMany
    ).toHaveBeenCalledExactlyOnceWith({ project: "project-http" });
    // after the Project: a failure leaves orphans, never a Project without them
    const deleted = httpDoubles.projects.deleteOne.mock.invocationCallOrder[0];
    expect(
      httpDoubles.projectComments.deleteMany.mock.invocationCallOrder[0]
    ).toBeGreaterThan(deleted);
  });

  it("deletes the Test Cases of a deleted project", async () => {
    const response = await context.request
      .delete("/api/projects/project-http")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(204);
    expect(httpDoubles.testCases.deleteMany).toHaveBeenCalledExactlyOnceWith({
      project: "project-http",
    });
    // after the Project: a failure leaves orphans, never a Project without them
    const deleted = httpDoubles.projects.deleteOne.mock.invocationCallOrder[0];
    expect(
      httpDoubles.testCases.deleteMany.mock.invocationCallOrder[0]
    ).toBeGreaterThan(deleted);
  });

  it("deletes the Test Runs of a deleted project", async () => {
    const runs = testRunStore.seed(testRun, {
      ...testRun,
      _id: "other-run",
      project: "other",
    });
    const remove = vi.spyOn(testRunStore, "removeProject");

    const response = await context.request
      .delete("/api/projects/project-http")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(204);
    expect([...runs.keys()]).toEqual(["other-run"]);
    // after the Project, as its Test Cases are
    const deleted = httpDoubles.projects.deleteOne.mock.invocationCallOrder[0];
    expect(remove.mock.invocationCallOrder[0]).toBeGreaterThan(deleted);
  });

  it("keeps the comments when the Drafts cannot be discarded", async () => {
    httpDoubles.deployDrafts.deleteMany.mockRejectedValue(new Error("down"));
    const runs = testRunStore.seed(testRun);

    const response = await context.request
      .delete("/api/projects/project-http")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(500);
    expect(httpDoubles.projects.deleteOne).not.toHaveBeenCalled();
    expect(httpDoubles.projectComments.deleteMany).not.toHaveBeenCalled();
    expect(httpDoubles.testCases.deleteMany).not.toHaveBeenCalled();
    expect(runs.size).toBe(1);
  });

  it.each(["other-user", "editor-user"])(
    "rejects project deletion by %s",
    async (user) => {
      const runs = testRunStore.seed(testRun);

      const response = await context.request
        .delete("/api/projects/project-http")
        .set("user-token", userToken(user));

      expect(response.status).toBe(404);
      expect(httpDoubles.projects.deleteOne).not.toHaveBeenCalled();
      expect(httpDoubles.projectComments.deleteMany).not.toHaveBeenCalled();
      expect(httpDoubles.testCases.deleteMany).not.toHaveBeenCalled();
      expect(runs.size).toBe(1);
    }
  );

  it("returns 404 when deleting an absent project", async () => {
    httpDoubles.projects.findOne.mockResolvedValue(null);

    const response = await context.request
      .delete("/api/projects/missing")
      .set("user-token", userToken());

    expect(response.status).toBe(404);
    expect(httpDoubles.projects.deleteOne).not.toHaveBeenCalled();
  });
});

describe("project authors", () => {
  const AUTHORS = [
    { _id: "owner-user", name: "Olivia Owner", email: "owner@example.com" },
    { _id: "other-user", name: "Otto Other", email: "other@example.com" },
  ];

  it("lists the authors' names and never their email", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      {
        _id: "project-1",
        title: "One",
        createdBy: { _id: "owner-user" },
        updatedBy: { _id: "other-user" },
      },
      { _id: "project-2", title: "Two", createdBy: { _id: "gone-user" } },
    ]);
    httpDoubles.usersCursor.toArray.mockResolvedValue(AUTHORS);

    const response = await context.request
      .get("/api/projects")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject([
      {
        createdBy: { _id: "owner-user", name: "Olivia Owner" },
        updatedBy: { _id: "other-user", name: "Otto Other" },
      },
      { createdBy: { _id: "gone-user" } },
    ]);
    expect(response.body[1].createdBy).toEqual({ _id: "gone-user" });
    expect(response.text).not.toContain("@example.com");
    expect(httpDoubles.users.find).toHaveBeenCalledExactlyOnceWith(
      { _id: { $in: ["owner-user", "other-user", "gone-user"] } },
      { projection: { _id: 1, name: 1 } }
    );
  });

  it("shows the authors' names on a project", async () => {
    Object.assign(scenario.project, { updatedBy: { _id: "other-user" } });
    httpDoubles.usersCursor.toArray.mockResolvedValue(AUTHORS);

    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.createdBy).toEqual({
      _id: "owner-user",
      name: "Olivia Owner",
    });
    expect(response.body.updatedBy).toEqual({
      _id: "other-user",
      name: "Otto Other",
    });
    expect(response.text).not.toContain("@example.com");
  });
});

describe("project listing", () => {
  it("filters the user's own projects by case-insensitive title search", async () => {
    const response = await context.request
      .get("/api/projects")
      .query({ search: "Image" })
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual({
      title: { $regex: /Image/i },
      archive: null,
      ...accessible("owner-user"),
    });
  });

  it("treats search text literally", async () => {
    const response = await context.request
      .get("/api/projects")
      .query({ search: "a(b" })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual({
      title: { $regex: /a\(b/i },
      archive: null,
      ...accessible("admin-user"),
    });
  });

  it("filters projects having all selected tags", async () => {
    const response = await context.request
      .get("/api/projects")
      .query({ tags: ["image", "video"] })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual({
      tags: { $all: ["image", "video"] },
      archive: null,
      ...accessible("admin-user"),
    });
  });

  it("accepts a single tag", async () => {
    const response = await context.request
      .get("/api/projects")
      .query({ tags: "image" })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual({
      tags: { $all: ["image"] },
      archive: null,
      ...accessible("admin-user"),
    });
  });

  it("rejects non-string tags", async () => {
    const response = await context.request
      .get("/api/projects?tags[$ne]=image")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.find).not.toHaveBeenCalled();
  });
});

// ADR 0028: keyset `cursor`, newest first, optional `limit`, bare array
describe("project list paging", () => {
  const CURSOR = "01JF8Z3K9QW7X2M4N6P8R0T1VY";

  it("answers a page as a bare array, newest first", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "project-2", title: "Two", cursor: CURSOR },
      { _id: "project-1", title: "One", cursor: "01JF8Z3K9QW7X2M4N6P8R0T1VX" },
    ]);

    const response = await context.request
      .get("/api/projects")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject([
      { _id: "project-2", cursor: CURSOR },
      { _id: "project-1", cursor: "01JF8Z3K9QW7X2M4N6P8R0T1VX" },
    ]);
    expect(httpDoubles.projectsCursor.sort).toHaveBeenCalledExactlyOnceWith({
      cursor: -1,
    });
  });

  it("reads the projects before a cursor", async () => {
    const response = await context.request
      .get("/api/projects")
      .query({ cursor: CURSOR })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual({
      cursor: { $lt: CURSOR },
      archive: null,
      ...accessible("owner-user"),
    });
  });

  it("reads the whole first page without a cursor", async () => {
    const response = await context.request
      .get("/api/projects")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual({
      archive: null,
      ...accessible("owner-user"),
    });
  });

  it.each(["short", `${CURSOR}0`, "01JF8Z3K9QW7X2M4N6P8R0T1V$"])(
    "rejects the cursor %s",
    async (cursor) => {
      const response = await context.request
        .get("/api/projects")
        .query({ cursor })
        .set("user-token", userToken());

      expect(response.status).toBe(400);
      expect(httpDoubles.projects.find).not.toHaveBeenCalled();
    }
  );

  it("rejects a cursor that is not a string", async () => {
    const response = await context.request
      .get(`/api/projects?cursor[$gt]=${CURSOR}`)
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.find).not.toHaveBeenCalled();
  });

  it("reads 20 projects without a page size", async () => {
    const response = await context.request
      .get("/api/projects")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.projectsCursor.limit).toHaveBeenCalledExactlyOnceWith(
      20
    );
  });

  it.each([
    { limit: "1", read: 1 },
    { limit: "50", read: 50 },
    { limit: "100", read: 100 },
  ])(
    "reads $read projects for the page size $limit",
    async ({ limit, read }) => {
      const response = await context.request
        .get("/api/projects")
        .query({ limit })
        .set("user-token", userToken());

      expect(response.status).toBe(200);
      expect(httpDoubles.projectsCursor.limit).toHaveBeenCalledExactlyOnceWith(
        read
      );
    }
  );

  it.each(["0", "-1", "101", "2.5", "many", ""])(
    "rejects the page size %j",
    async (limit) => {
      const response = await context.request
        .get("/api/projects")
        .query({ limit })
        .set("user-token", userToken());

      expect(response.status).toBe(400);
      expect(httpDoubles.projects.find).not.toHaveBeenCalled();
    }
  );

  it("pages a filtered list with its page size", async () => {
    const response = await context.request
      .get("/api/projects")
      .query({ ungrouped: "true", tags: "image", cursor: CURSOR, limit: "5" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual({
      tags: { $all: ["image"] },
      group: null,
      cursor: { $lt: CURSOR },
      archive: null,
      ...accessible("owner-user"),
    });
    expect(httpDoubles.projectsCursor.limit).toHaveBeenCalledExactlyOnceWith(5);
  });
});

describe("project groups", () => {
  it("filters projects by group", async () => {
    const response = await context.request
      .get("/api/projects")
      .query({ group: "Marketing" })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual({
      group: "Marketing",
      archive: null,
      ...accessible("admin-user"),
    });
  });

  it("filters projects outside any group", async () => {
    const response = await context.request
      .get("/api/projects")
      .query({ ungrouped: "true" })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual({
      group: null,
      archive: null,
      ...accessible("admin-user"),
    });
  });

  it("rejects a non-boolean ungrouped flag", async () => {
    const response = await context.request
      .get("/api/projects")
      .query({ ungrouped: "yes" })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.find).not.toHaveBeenCalled();
  });

  it("rejects a non-string group", async () => {
    const response = await context.request
      .get("/api/projects?group[$ne]=Marketing")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.find).not.toHaveBeenCalled();
  });

  it("lists sorted groups of the user's own projects", async () => {
    httpDoubles.projects.distinct.mockResolvedValue(["Sales", null, "Ads"]);

    const response = await context.request
      .get("/api/projects/groups")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual(["Ads", "Sales"]);
    expect(httpDoubles.projects.distinct).toHaveBeenCalledWith(
      "group",
      accessible("owner-user")
    );
  });

  it("counts projects per group of the user's own projects", async () => {
    httpDoubles.projectsAggregation.toArray.mockResolvedValue([
      { group: "Ads", count: 2 },
      { group: "Sales", count: 1 },
    ]);

    const response = await context.request
      .get("/api/projects/groups/counts")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { group: "Ads", count: 2 },
      { group: "Sales", count: 1 },
    ]);
    expect(httpDoubles.projects.aggregate.mock.calls[0][0][0]).toEqual({
      $match: {
        group: { $nin: [null, ""] },
        archive: null,
        ...accessible("owner-user"),
      },
    });
  });

  it("lists only an admin's own groups", async () => {
    const response = await context.request
      .get("/api/projects/groups")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.distinct).toHaveBeenCalledWith(
      "group",
      accessible("admin-user")
    );
  });

  it("renames a folder with its subfolders in owned projects", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "a", group: "Marketing" },
      { _id: "b", group: "Marketing / Video" },
    ]);

    const response = await context.request
      .post("/api/projects/groups/rename")
      .set("user-token", userToken("owner-user"))
      .send({ from: "Marketing", to: " Sales/Ads " });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ renamed: 2 });
    const [filter] = httpDoubles.projects.find.mock.calls[0];
    expect(filter.$or).toEqual(accessible("owner-user").$or);
    expect(filter.group.$regex.test("Marketing/Video")).toBe(true);
    expect(filter.group.$regex.test("Marketing2")).toBe(false);
    expect(httpDoubles.projects.bulkWrite).toHaveBeenCalledExactlyOnceWith([
      {
        updateOne: {
          filter: { _id: "a" },
          update: { $set: { group: "Sales/Ads" } },
        },
      },
      {
        updateOne: {
          filter: { _id: "b" },
          update: { $set: { group: "Sales/Ads/Video" } },
        },
      },
    ]);
  });

  it("renames folders of all projects for admins", async () => {
    const response = await context.request
      .post("/api/projects/groups/rename")
      .set("user-token", userToken("admin-user"))
      .send({ from: "Marketing", to: "Sales" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ renamed: 0 });
    expect(httpDoubles.projects.find.mock.calls[0][0]).not.toHaveProperty(
      "$or"
    );
    expect(httpDoubles.projects.bulkWrite).not.toHaveBeenCalled();
  });

  it.each([
    { from: "Marketing", to: " / " },
    { from: "Marketing", to: "Marketing/Video" },
    { from: "Marketing" },
    { from: { $ne: "" }, to: "Sales" },
  ])("rejects an invalid rename %j", async (body) => {
    const response = await context.request
      .post("/api/projects/groups/rename")
      .set("user-token", userToken("owner-user"))
      .send(body);

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.bulkWrite).not.toHaveBeenCalled();
  });

  it("rejects a rename making a group too long", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "a", group: `Marketing/${"x".repeat(90)}` },
    ]);

    const response = await context.request
      .post("/api/projects/groups/rename")
      .set("user-token", userToken("owner-user"))
      .send({ from: "Marketing", to: "y".repeat(20) });

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.bulkWrite).not.toHaveBeenCalled();
  });
});

describe("project settings", () => {
  it.each(["owner-user", "admin-user"])(
    "allows %s to move a project to a trimmed group",
    async (user) => {
      const response = await context.request
        .post("/api/projects/project-http/settings")
        .set("user-token", userToken(user))
        .send({ group: "  Marketing " });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        group: "Marketing",
        updatedAt: HTTP_TEST_TIME.toISOString(),
        updatedBy: { _id: user },
      });
      expect(httpDoubles.projects.updateOne).toHaveBeenCalledExactlyOnceWith(
        { _id: "project-http" },
        {
          $set: {
            group: "Marketing",
            updatedAt: HTTP_TEST_TIME,
            updatedBy: { _id: user },
          },
        }
      );
    }
  );

  it.each([{ group: "" }, { group: "   " }, { group: null }, {}])(
    "removes a project from its group on %j",
    async (body) => {
      const response = await context.request
        .post("/api/projects/project-http/settings")
        .set("user-token", userToken())
        .send(body);

      expect(response.status).toBe(200);
      expect(response.body.group).toBeNull();
      expect(httpDoubles.projects.updateOne.mock.calls[0][1]).toEqual({
        $set: expect.objectContaining({ group: null }),
      });
    }
  );

  it.each([{ group: 42 }, { group: "x".repeat(101) }])(
    "rejects invalid settings %j",
    async (body) => {
      const response = await context.request
        .post("/api/projects/project-http/settings")
        .set("user-token", userToken())
        .send(body);

      expect(response.status).toBe(400);
      expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
    }
  );

  it("rejects settings updates by other users", async () => {
    const response = await context.request
      .post("/api/projects/project-http/settings")
      .set("user-token", userToken("other-user"))
      .send({ group: "Marketing" });

    expect(response.status).toBe(404);
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });
});

describe("available project tags", () => {
  it("lists sorted tags of the user's own projects", async () => {
    httpDoubles.projects.distinct.mockResolvedValue(["video", "", "image"]);

    const response = await context.request
      .get("/api/projects/tags/available")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual(["image", "video"]);
    expect(httpDoubles.projects.distinct).toHaveBeenCalledWith("tags", {
      archive: null,
      ...accessible("owner-user"),
    });
  });

  it("lists only an admin's own tags", async () => {
    const response = await context.request
      .get("/api/projects/tags/available")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.distinct).toHaveBeenCalledWith("tags", {
      archive: null,
      ...accessible("admin-user"),
    });
  });
});

describe("Node in a pipeline patch", () => {
  function addedNodePatch(node: object) {
    const { pipeline } = scenario.project;
    return diff(pipeline, {
      ...pipeline,
      nodes: { ...pipeline.nodes, script_1: node },
    });
  }

  async function patchAsRegularUser(node: object) {
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ pipeline: addedNodePatch(node) });

    expect(response.status).toBe(200);
    const [, { $set }] = httpDoubles.projects.updateOne.mock.calls[0];
    return $set.pipeline.nodes.script_1;
  }

  it("keeps a Script Node's Environment and isolation mark and drops a sign", async () => {
    const script =
      'export async function run({ inputs }) { return { __type: "next", outputs: { b: inputs.a } }; }';

    const written = await patchAsRegularUser({
      _id: "script",
      title: "Script",
      source: "script",
      execution: "regular",
      arrange: { x: 10, y: 10 },
      script,
      sign: "stale",
      isolated: true,
      environment: { OPENAI_KEY: { type: "string" } },
      inputs: { a: { type: "string", title: "A" } },
      outputs: { b: { type: "string", title: "B" } },
    });

    expect(written).toMatchObject({
      script,
      isolated: true,
      environment: { OPENAI_KEY: { type: "string" } },
      inputs: { a: { type: "string", title: "A" } },
      outputs: { b: { type: "string", title: "B" } },
    });
    expect(written.sign).toBeUndefined();
  });

  it("lets a Script Node's script point at published code", async () => {
    const script = "registry:echo_package@2/echo_node/script.js";

    const written = await patchAsRegularUser({
      _id: "script",
      title: "Script",
      source: "script",
      execution: "regular",
      arrange: { x: 10, y: 10 },
      script,
      inputs: {},
      outputs: {},
    });

    expect(written.script).toBe(script);
  });

  it("lets a regular user edit the script of a catalog node", async () => {
    const script = "export async function run() {}";

    const written = await patchAsRegularUser({
      _id: "echo_node",
      title: "Echo",
      source: "catalog",
      execution: "rapid",
      arrange: { x: 10, y: 10 },
      script,
      inputs: {},
      outputs: {},
    });

    expect(written.script).toBe(script);
  });
});

describe("pipeline replacement patch", () => {
  function replacedPipeline() {
    return {
      name: "Replaced pipeline",
      version: 2,
      start: { nodes: ["other_node"] },
      inputs: {},
      outputs: {},
      flows: {},
      nodes: {
        other_node: {
          _id: "other_node",
          title: "Other",
          arrange: { x: 5, y: 5 },
          execution: "regular",
          script: "export async function run() {}",
          inputs: {},
          outputs: {},
        },
      },
    };
  }

  async function patchPipeline(pipeline: object) {
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ pipeline: diff(scenario.project.pipeline, pipeline) });

    expect(response.status).toBe(200);
    const [, { $set }] = httpDoubles.projects.updateOne.mock.calls[0];
    return $set;
  }

  it("writes the replacement and the project fields derived from it", async () => {
    Object.assign(scenario.project.pipeline, { tags: ["image", "video"] });
    Object.assign(scenario.project, { tags: ["image", "video"] });
    const pipeline = { ...replacedPipeline(), tags: ["audio"] };

    const $set = await patchPipeline(pipeline);

    expect($set.pipeline).toEqual(pipeline);
    expect($set.title).toBe("Replaced pipeline");
    expect($set.tags).toEqual(["audio"]);
  });

  it("clears the project tags when the pipeline loses its tags", async () => {
    Object.assign(scenario.project.pipeline, { tags: ["image", "video"] });
    Object.assign(scenario.project, { tags: ["image", "video"] });

    const $set = await patchPipeline(replacedPipeline());

    expect($set.pipeline.tags).toBeUndefined();
    expect($set.tags).toEqual([]);
  });
});

describe("pipeline script in a patch by a regular user", () => {
  function patchPipeline(change: object) {
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
    const { pipeline } = scenario.project;

    return context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ pipeline: diff(pipeline, { ...pipeline, ...change }) });
  }

  it("saves other edits of a pipeline whose script it leaves alone", async () => {
    Object.assign(scenario.project.pipeline, { script: "kept" });

    const response = await patchPipeline({ name: "Renamed pipeline" });

    expect(response.status).toBe(200);
    const [, { $set }] = httpDoubles.projects.updateOne.mock.calls[0];
    expect($set.pipeline.script).toBe("kept");
    expect($set.title).toBe("Renamed pipeline");
  });

  it.each([
    { name: "adding", before: undefined, after: "added" },
    { name: "changing", before: "kept", after: "changed" },
  ])("refuses $name the pipeline script", async ({ before, after }) => {
    Object.assign(scenario.project.pipeline, { script: before });

    const response = await patchPipeline({ script: after });

    expect(response.status).toBe(400);
    expect(response.text).toBe("You can't edit pipeline script");
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });
});

describe("project environment patch", () => {
  beforeEach(() => {
    const declared = [
      "API_URL",
      "ARTWORKS_PASSWORD",
      "ARTWORKS_URL",
      "ARTWORKS_USER",
      "BASE_URL",
      "MULEROUTER_API_KEY",
      "OPENAI_KEY",
      "RETRIES",
    ];
    Object.assign(scenario.project.pipeline.nodes.echo_node, {
      environment: Object.fromEntries(
        declared.map((name) => [name, { type: "string" }])
      ),
    });
  });

  function storeProjectEnvironment(variables: object, visible?: string[]) {
    const environment = toInstance({ variables, visible }, Environment);
    encrypt(environment);
    Object.assign(scenario.project, { environment: toPlain(environment) });
  }

  /** The Project Environment written to MongoDB, decrypted. */
  function writtenEnvironment() {
    const [, { $set }] = httpDoubles.projects.updateOne.mock.calls[0];
    const environment = toInstance($set.environment, Environment);
    decrypt(environment);
    return {
      variables: Object.fromEntries(environment.variables),
      visible: environment.visible,
    };
  }

  it.each([
    {
      name: "drops the value of a Secret Variable made visible without a new value",
      sent: "[encrypted]",
      stored: undefined,
      visible: [],
    },
    {
      name: "keeps the new value of a Secret Variable made visible",
      sent: "sk-new",
      stored: "sk-new",
      visible: ["OPENAI_KEY"],
    },
  ])("$name", async ({ sent, stored, visible }) => {
    storeProjectEnvironment({ OPENAI_KEY: "sk-project", RETRIES: 3 });
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
    const delta = diff(
      { variables: { OPENAI_KEY: "[encrypted]", RETRIES: 3 } },
      { variables: { OPENAI_KEY: sent, RETRIES: 3 }, visible: ["OPENAI_KEY"] }
    );

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ environment: delta });

    expect(response.status).toBe(200);
    expect(writtenEnvironment()).toEqual({
      variables: { OPENAI_KEY: stored, RETRIES: 3 },
      visible,
    });
  });

  it("doesn't reveal a secret edited in place by a text delta", async () => {
    const secret = `sk-project-${"a".repeat(70)}`;
    storeProjectEnvironment({ OPENAI_KEY: secret });
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
    const delta = {
      variables: { OPENAI_KEY: ["@@ -0,0 +1,1 @@\n+x\n", 0, 2] },
      visible: [["OPENAI_KEY"]],
    };

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ environment: delta });

    expect(response.status).toBe(200);
    expect(writtenEnvironment().variables.OPENAI_KEY).not.toContain(secret);
  });

  it("keeps a stored secret the delta doesn't touch", async () => {
    storeProjectEnvironment({ OPENAI_KEY: "sk-project", RETRIES: 3 });
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
    const delta = diff(
      { variables: { OPENAI_KEY: "[encrypted]", RETRIES: 3 } },
      { variables: { OPENAI_KEY: "[encrypted]", RETRIES: 4 } }
    );

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ environment: delta });

    expect(response.status).toBe(200);
    expect(writtenEnvironment()).toEqual({
      variables: { OPENAI_KEY: "sk-project", RETRIES: 4 },
      visible: undefined,
    });
  });

  it("never reveals a secret through a visible Variable of the same v1 name", async () => {
    storeProjectEnvironment(
      { OPEN_PAAS_PASSWORD: "shown", ARTWORKS_PASSWORD: "secret" },
      ["OPEN_PAAS_PASSWORD"]
    );
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
    const delta = diff(
      { variables: { OPEN_PAAS_PASSWORD: "shown" } },
      { variables: { OPEN_PAAS_PASSWORD: "shown", API_URL: "https://x" } }
    );

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ environment: delta });

    expect(response.status).toBe(200);
    expect(writtenEnvironment()).toEqual({
      variables: { ARTWORKS_PASSWORD: "secret", API_URL: "https://x" },
      visible: [],
    });
  });

  it("renames the ArtWorks Variables of a Project Environment pasted from Piper v1", async () => {
    storeProjectEnvironment({ OPEN_PAAS_PASSWORD: "stored" });
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
    const delta = diff(
      { variables: { OPEN_PAAS_PASSWORD: "[encrypted]" } },
      {
        variables: { OPEN_PAAS_USER: "artist", OPEN_PAAS_PASSWORD: "[hidden]" },
      }
    );

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ environment: delta });

    expect(response.status).toBe(200);
    expect(writtenEnvironment()).toEqual({
      variables: { ARTWORKS_USER: "artist", ARTWORKS_PASSWORD: "stored" },
      visible: undefined,
    });
  });

  it("takes a new value sent under a v1 name over the stored secret", async () => {
    storeProjectEnvironment({ ARTWORKS_PASSWORD: "old" });
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
    const delta = diff(
      { variables: { ARTWORKS_PASSWORD: "[encrypted]" } },
      {
        variables: {
          ARTWORKS_PASSWORD: "[encrypted]",
          OPEN_PAAS_PASSWORD: "new",
        },
      }
    );

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ environment: delta });

    expect(response.status).toBe(200);
    expect(writtenEnvironment()).toEqual({
      variables: { ARTWORKS_PASSWORD: "new" },
      visible: undefined,
    });
  });

  it("keeps a stored secret when the placeholder pasted from Piper v1 is sent", async () => {
    storeProjectEnvironment({ OPENAI_KEY: "sk-project" });
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
    const delta = diff(
      { variables: { OPENAI_KEY: "[encrypted]" } },
      {
        variables: { OPENAI_KEY: "[hidden]", MULEROUTER_API_KEY: "[hidden]" },
      }
    );

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ environment: delta });

    expect(response.status).toBe(200);
    expect(writtenEnvironment()).toEqual({
      variables: { OPENAI_KEY: "sk-project" },
      visible: undefined,
    });
  });

  it("binds a project variable to a global variable and drops its own value", async () => {
    storeProjectEnvironment({ OPENAI_KEY: "sk-project", RETRIES: 3 });
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
    const delta = diff(
      { variables: { OPENAI_KEY: "[encrypted]", RETRIES: 3 } },
      {
        variables: { OPENAI_KEY: "[encrypted]", RETRIES: 3 },
        bindings: { OPENAI_KEY: "OPENAI_KEY_WORK" },
      }
    );

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ environment: delta });

    expect(response.status).toBe(200);
    const [, { $set }] = httpDoubles.projects.updateOne.mock.calls[0];
    expect($set.environment.bindings).toEqual({
      OPENAI_KEY: "OPENAI_KEY_WORK",
    });
    expect(writtenEnvironment().variables).toEqual({ RETRIES: 3 });
  });

  it("drops the overrides and bindings of Variables no Node declares", async () => {
    storeProjectEnvironment({ OPENAI_KEY: "sk-project", STALE: "old" }, [
      "STALE",
    ]);
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
    const delta = diff(
      { variables: { OPENAI_KEY: "[encrypted]", STALE: "old" } },
      {
        variables: { OPENAI_KEY: "[encrypted]", STALE: "old" },
        visible: ["STALE"],
        bindings: { RETRIES: "RETRIES_WORK", GONE: "OPENAI_KEY" },
      }
    );

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ environment: delta });

    expect(response.status).toBe(200);
    const [, { $set }] = httpDoubles.projects.updateOne.mock.calls[0];
    expect($set.environment.bindings).toEqual({ RETRIES: "RETRIES_WORK" });
    expect(writtenEnvironment()).toEqual({
      variables: { OPENAI_KEY: "sk-project" },
      visible: [],
    });
  });

  it("drops the overrides of a removed Node's Variables when the pipeline is saved", async () => {
    storeProjectEnvironment({ OPENAI_KEY: "sk-project", RETRIES: 3 });
    const { pipeline } = scenario.project;
    Object.assign(pipeline.nodes.echo_node, {
      environment: {
        OPENAI_KEY: { type: "string" },
        RETRIES: { type: "number" },
      },
    });
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
    const delta = diff(pipeline, {
      ...pipeline,
      nodes: {
        echo_node: {
          ...pipeline.nodes.echo_node,
          environment: { OPENAI_KEY: { type: "string" } },
        },
      },
    });

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ pipeline: delta });

    expect(response.status).toBe(200);
    expect(writtenEnvironment()).toEqual({
      variables: { OPENAI_KEY: "sk-project" },
      visible: undefined,
    });
  });

  it.each([
    { name: "to an invalid name", bindings: { OPENAI_KEY: "not a name" } },
    { name: "of an invalid name", bindings: { "not a name": "OPENAI_KEY" } },
  ])("rejects a binding $name", async ({ bindings }) => {
    storeProjectEnvironment({});
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
    const delta = diff({ variables: {} }, { variables: {}, bindings });

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ environment: delta });

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it("shows a Visible Variable when the project is read", async () => {
    storeProjectEnvironment(
      { OPENAI_KEY: "sk-project", BASE_URL: "https://a" },
      ["BASE_URL"]
    );

    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.environment.variables).toEqual({
      OPENAI_KEY: "[encrypted]",
      BASE_URL: "https://a",
    });
    expect(response.body.environment.visible).toEqual(["BASE_URL"]);
  });
});

describe("unique project titles", () => {
  function otherProjectHas(title: string) {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "other-project", title },
    ]);
  }

  function duplicateKey() {
    return new MongoServerError({
      message: "E11000 duplicate key error",
      code: 11000,
      keyPattern: { title: 1 },
    });
  }

  function renamePatch(name: string) {
    const { pipeline } = scenario.project;
    return diff(pipeline, { ...pipeline, name });
  }

  it("saves the title without outer spaces", async () => {
    const response = await context.request
      .post("/api/projects")
      .set("user-token", userToken())
      .send({ title: "  Spaced title ", pipeline: pipelineFixture() });

    expect(response.status).toBe(200);
    expect(response.body.title).toBe("Spaced title");
    expect(httpDoubles.projects.find).toHaveBeenCalledExactlyOnceWith(
      { "createdBy._id": "owner-user", title: "Spaced title" },
      { collation: { locale: "en", strength: 2 }, projection: { _id: 1 } }
    );
  });

  it("rejects creating a project with a taken title", async () => {
    otherProjectHas("demo project");

    const response = await context.request
      .post("/api/projects")
      .set("user-token", userToken())
      .send({ title: "Demo project", pipeline: pipelineFixture() });

    expect(response.status).toBe(409);
    expect(response.text).toBe("A project with this title already exists");
    expect(httpDoubles.projects.insertOne).not.toHaveBeenCalled();
  });

  it("answers 409 when another request took the title first", async () => {
    httpDoubles.projects.insertOne.mockRejectedValue(duplicateKey());

    const response = await context.request
      .post("/api/projects")
      .set("user-token", userToken())
      .send({ title: "Demo project", pipeline: pipelineFixture() });

    expect(response.status).toBe(409);
  });

  it.each(["Shrt", "x".repeat(161)])(
    "rejects a title outside 5 to 160 characters",
    async (title) => {
      const response = await context.request
        .post("/api/projects")
        .set("user-token", userToken())
        .send({ title, pipeline: pipelineFixture() });

      expect(response.status).toBe(400);
      expect(httpDoubles.projects.insertOne).not.toHaveBeenCalled();
    }
  );

  it("rejects renaming the pipeline to another project's title", async () => {
    otherProjectHas("Taken title");

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ pipeline: renamePatch("Taken title") });

    expect(response.status).toBe(409);
    expect(httpDoubles.projects.find).toHaveBeenCalledExactlyOnceWith(
      {
        "createdBy._id": "owner-user",
        title: "Taken title",
        _id: { $ne: "project-http" },
      },
      { collation: { locale: "en", strength: 2 }, projection: { _id: 1 } }
    );
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it("rejects a rename whose trimmed name is shorter than 5 characters", async () => {
    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ pipeline: renamePatch("  abc  ") });

    expect(response.status).toBe(400);
    expect(response.text).toBe("Project title must have 5 to 160 characters");
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it("checks an admin's rename against the owner's titles", async () => {
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken("admin-user"))
      .send({ pipeline: renamePatch("Fresh title") });

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toMatchObject({
      "createdBy._id": "owner-user",
    });
  });

  it("renames the project with the pipeline when the title is free", async () => {
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ pipeline: renamePatch(" Fresh title ") });

    expect(response.status).toBe(200);
    const [, { $set }] = httpDoubles.projects.updateOne.mock.calls[0];
    expect($set.title).toBe("Fresh title");
  });

  it("doesn't check the title when the pipeline keeps the project's name", async () => {
    scenario.project.pipeline.name = scenario.project.title;
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ pipeline: renamePatch(scenario.project.title) });

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find).not.toHaveBeenCalled();
  });

  it("answers 409 when a concurrent rename took the title first", async () => {
    httpDoubles.projects.updateOne.mockRejectedValue(duplicateKey());

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send({ pipeline: renamePatch("Fresh title") });

    expect(response.status).toBe(409);
  });
});

describe("project patch validation", () => {
  it.each([
    { name: "a Pipeline delta", body: { pipeline: "not a delta" } },
    { name: "a Launch Request delta", body: { launchRequest: "not a delta" } },
    { name: "an Environment delta", body: { environment: 42 } },
  ])("refuses $name that isn't an object", async ({ body }) => {
    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send(body);

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });
});

describe("project patch response", () => {
  beforeEach(() => {
    Object.assign(scenario.project.pipeline.nodes.echo_node, {
      environment: {
        OPENAI_KEY: { type: "string" },
        RETRIES: { type: "string" },
      },
    });
    const environment = toInstance(
      { variables: { OPENAI_KEY: "sk-project", RETRIES: 3 } },
      Environment
    );
    encrypt(environment);
    Object.assign(scenario.project, { environment: toPlain(environment) });
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
  });

  function patch(body: object) {
    return context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken())
      .send(body);
  }

  function pipelineChange(change: object) {
    const { pipeline } = scenario.project;
    return { pipeline: diff(pipeline, { ...pipeline, ...change }) };
  }

  /** The project as `GET` answers after the patch was written. */
  async function readAfterWrite() {
    const [, { $set }] = httpDoubles.projects.updateOne.mock.calls[0];
    Object.assign(scenario.project, structuredClone($set));

    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    return response.body;
  }

  it("answers a renamed pipeline with the stored title and pipeline", async () => {
    const response = await patch(pipelineChange({ name: " Fresh title " }));

    expect(response.status).toBe(200);
    expect(response.body.revision).not.toBe("revision-1");
    expect(response.body.title).toBe("Fresh title");
    expect(response.body.pipeline.name).toBe(" Fresh title ");
    expect(response.body).not.toHaveProperty("launchRequest");
    expect(response.body).not.toHaveProperty("environment");
    const stored = await readAfterWrite();
    expect(response.body.title).toBe(stored.title);
    expect(response.body.pipeline).toEqual(stored.pipeline);
  });

  it("answers a pipeline change with the Environment it pruned, shown", async () => {
    const response = await patch(
      pipelineChange({
        nodes: {
          echo_node: {
            ...scenario.project.pipeline.nodes.echo_node,
            environment: { OPENAI_KEY: { type: "string" } },
          },
        },
      })
    );

    expect(response.status).toBe(200);
    expect(response.body.environment.variables).toEqual({
      OPENAI_KEY: "[encrypted]",
    });
    const stored = await readAfterWrite();
    expect(response.body.environment).toEqual(stored.environment);
  });

  it("answers an Environment patch with the shown Environment only", async () => {
    const response = await patch({
      environment: diff(
        { variables: { OPENAI_KEY: "[encrypted]", RETRIES: 3 } },
        { variables: { OPENAI_KEY: "[encrypted]", RETRIES: 4 } }
      ),
    });

    expect(response.status).toBe(200);
    expect(response.body.environment.variables).toEqual({
      OPENAI_KEY: "[encrypted]",
      RETRIES: 4,
    });
    expect(JSON.stringify(response.body)).not.toContain("sk-project");
    expect(response.body).not.toHaveProperty("pipeline");
    expect(response.body).not.toHaveProperty("title");
    const stored = await readAfterWrite();
    expect(response.body.environment).toEqual(stored.environment);
  });

  it("answers a Launch Request patch with the stored Launch Request only", async () => {
    const { launchRequest } = scenario.project;
    const changed = structuredClone(launchRequest);
    Object.assign(changed.inputs, { prompt: "changed" });

    const response = await patch({
      launchRequest: diff(launchRequest, changed),
    });

    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty("pipeline");
    expect(response.body).not.toHaveProperty("environment");
    const stored = await readAfterWrite();
    expect(response.body.launchRequest).toEqual(stored.launchRequest);
    expect(response.body.launchRequest.inputs.prompt).toBe("changed");
  });
});

// ADR 0042: Archived Projects are left out unless `archived=true` asks
describe("Archived Projects in lists", () => {
  it.each([
    { archived: undefined, filter: { archive: null } },
    { archived: "false", filter: { archive: null } },
    { archived: "true", filter: {} },
  ])(
    "lists with $filter for archived=$archived",
    async ({ archived, filter }) => {
      const response = await context.request
        .get("/api/projects")
        .query({ archived })
        .set("user-token", userToken());

      expect(response.status).toBe(200);
      expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual({
        ...filter,
        ...accessible("owner-user"),
      });
    }
  );

  it("rejects a non-boolean archived flag", async () => {
    const response = await context.request
      .get("/api/projects")
      .query({ archived: "yes" })
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.find).not.toHaveBeenCalled();
  });

  it("returns the archive of a row, naming who archived it", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      {
        _id: "project-1",
        createdBy: { _id: "owner-user" },
        archive: {
          createdBy: { _id: "other-user" },
          createdAt: new Date("2025-02-01T00:00:00.000Z"),
        },
      },
    ]);
    httpDoubles.usersCursor.toArray.mockResolvedValue([
      { _id: "other-user", name: "Otto Other" },
    ]);

    const response = await context.request
      .get("/api/projects")
      .query({ archived: "true" })
      .set("user-token", userToken());

    expect(response.body[0].archive).toEqual({
      createdBy: { _id: "other-user", name: "Otto Other" },
      createdAt: "2025-02-01T00:00:00.000Z",
    });
    expect(httpDoubles.projects.find.mock.calls[0][1].projection).toMatchObject(
      { archive: 1 }
    );
  });

  it.each([
    { query: "", filter: { archive: null } },
    { query: "?archived=true", filter: {} },
  ])(
    "lists the tags of $filter for the query '$query'",
    async ({ query, filter }) => {
      const response = await context.request
        .get(`/api/projects/tags/available${query}`)
        .set("user-token", userToken());

      expect(response.status).toBe(200);
      expect(httpDoubles.projects.distinct).toHaveBeenCalledExactlyOnceWith(
        "tags",
        { ...filter, ...accessible("owner-user") }
      );
    }
  );

  it.each([
    { query: "", filter: { archive: null } },
    { query: "?archived=true", filter: {} },
  ])(
    "counts the groups of $filter for the query '$query'",
    async ({ query, filter }) => {
      const response = await context.request
        .get(`/api/projects/groups/counts${query}`)
        .set("user-token", userToken());

      expect(response.status).toBe(200);
      expect(httpDoubles.projects.aggregate.mock.calls[0][0][0].$match).toEqual(
        {
          group: { $nin: [null, ""] },
          ...filter,
          ...accessible("owner-user"),
        }
      );
    }
  );
});
