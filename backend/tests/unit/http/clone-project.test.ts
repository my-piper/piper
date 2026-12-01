import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { HTTP_TEST_TIME, userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  scenario = httpScenario();
  httpDoubles.projects.find.mockImplementation(() => ({
    limit: () => ({ toArray: async () => [] }),
  }));
  httpDoubles.teams.findOne.mockResolvedValue(null);
  context = await createHttpApp([() => import("api/projects/clone-project")]);
});

describe("cloning a project over HTTP", () => {
  it("stores a copy owned by the caller and returns its summary", async () => {
    Object.assign(scenario.project, { tags: ["alpha"] });

    const response = await context.request
      .post("/api/projects/project-http/clone")
      .set("user-token", userToken())
      .send({ title: "Cloned title" });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      _id: "http-generated-id",
      title: "Cloned title",
      tags: ["alpha"],
      createdBy: { _id: "owner-user" },
      createdAt: HTTP_TEST_TIME.toISOString(),
    });
    expect(response.body).not.toHaveProperty("pipeline");
    expect(response.body).not.toHaveProperty("launchRequest");
    expect(response.body).not.toHaveProperty("environment");
    expect(httpDoubles.projects.insertOne.mock.calls[0][0]).toMatchObject({
      _id: "http-generated-id",
      title: "Cloned title",
      pipeline: { name: "Cloned title" },
    });
  });

  it("names the copy after the source without a body", async () => {
    const response = await context.request
      .post("/api/projects/project-http/clone")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.title).toBe("Contract project (copy)");
  });

  it("lets a member of the source's Team clone it", async () => {
    scenario.users.set("member-user", {
      ...scenario.users.get("other-user"),
      _id: "member-user",
    });
    Object.assign(scenario.project, { team: { _id: "team-a" } });
    httpDoubles.teams.findOne.mockResolvedValue({
      _id: "team-a",
      members: ["member-user"],
    });

    const response = await context.request
      .post("/api/projects/project-http/clone")
      .set("user-token", userToken("member-user"))
      .send({ title: "Member copy" });

    expect(response.status).toBe(200);
    expect(response.body.createdBy).toEqual({ _id: "member-user" });
  });

  it("hides the project from a user who may not open it", async () => {
    const response = await context.request
      .post("/api/projects/project-http/clone")
      .set("user-token", userToken("other-user"))
      .send({ title: "Other copy" });

    expect(response.status).toBe(404);
    expect(httpDoubles.projects.insertOne).not.toHaveBeenCalled();
  });

  it("returns 404 for a missing project", async () => {
    httpDoubles.projects.findOne.mockResolvedValue(null);

    const response = await context.request
      .post("/api/projects/missing/clone")
      .set("user-token", userToken());

    expect(response.status).toBe(404);
  });

  it("requires a login", async () => {
    const response = await context.request
      .post("/api/projects/project-http/clone")
      .send({ title: "Anonymous" });

    expect(response.status).toBe(401);
    expect(httpDoubles.projects.insertOne).not.toHaveBeenCalled();
  });

  it.each([
    { kind: "a short title", body: { title: "abc" } },
    { kind: "a non-string title", body: { title: 12345 } },
    {
      kind: "an unknown Team",
      body: { title: "Fresh title", team: { _id: "nope" } },
    },
    { kind: "a Team without an ID", body: { title: "Fresh title", team: {} } },
  ])("rejects $kind with 400", async ({ body }) => {
    const response = await context.request
      .post("/api/projects/project-http/clone")
      .set("user-token", userToken())
      .send(body);

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.insertOne).not.toHaveBeenCalled();
  });

  it("answers 409 when the title is taken", async () => {
    httpDoubles.projects.find.mockImplementation(() => ({
      limit: () => ({ toArray: async () => [{ _id: "existing" }] }),
    }));

    const response = await context.request
      .post("/api/projects/project-http/clone")
      .set("user-token", userToken())
      .send({ title: "Taken title" });

    expect(response.status).toBe(409);
    expect(httpDoubles.projects.insertOne).not.toHaveBeenCalled();
  });
});
