import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  scenario = httpScenario();
  context = await createHttpApp([
    () => import("api/projects/comments/add-comment"),
    () => import("api/projects/comments/list-comments"),
    () => import("api/projects/get-project-summary"),
  ]);
});

describe("project comments and summary", () => {
  it.each(["owner-user", "admin-user"])(
    "lets %s read comments and the summary",
    async (user) => {
      httpDoubles.projectComments.countDocuments.mockResolvedValue(2);

      const comments = await context.request
        .get("/api/projects/project-http/comments")
        .set("user-token", userToken(user));
      const summary = await context.request
        .get("/api/projects/project-http/summary")
        .set("user-token", userToken(user));

      expect(comments.status).toBe(200);
      expect(summary.status).toBe(200);
      expect(summary.body).toEqual({ comments: 2 });
    }
  );

  it("lets the owner comment on a project", async () => {
    const response = await context.request
      .post("/api/projects/project-http/comments")
      .set("user-token", userToken("owner-user"))
      .send({ message: "Looks good" });

    expect(response.status).toBe(200);
    expect(httpDoubles.projectComments.insertOne).toHaveBeenCalledOnce();
  });

  it.each([
    ["reading comments of", "get", "/api/projects/project-http/comments"],
    ["commenting on", "post", "/api/projects/project-http/comments"],
    ["reading the summary of", "get", "/api/projects/project-http/summary"],
  ] as const)(
    "hides a project from another user %s it",
    async (_action, method, url) => {
      const response = await context.request[method](url)
        .set("user-token", userToken("other-user"))
        .send({ message: "Hi" });

      expect(response.status).toBe(404);
      expect(httpDoubles.projectComments.insertOne).not.toHaveBeenCalled();
      expect(httpDoubles.projectComments.find).not.toHaveBeenCalled();
      expect(httpDoubles.projectComments.countDocuments).not.toHaveBeenCalled();
    }
  );
});

describe("project comment pages", () => {
  it.each([
    { query: {}, limit: 20 },
    { query: { limit: "5" }, limit: 5 },
  ])("reads $limit comments for $query", async ({ query, limit }) => {
    const response = await context.request
      .get("/api/projects/project-http/comments")
      .query(query)
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.projectCommentsCursor.limit).toHaveBeenCalledWith(limit);
  });

  it.each(["0", "101", "many"])("answers 400 to limit %s", async (limit) => {
    const response = await context.request
      .get("/api/projects/project-http/comments")
      .query({ limit })
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.projectComments.find).not.toHaveBeenCalled();
  });
});

describe("project comment authors", () => {
  it("lists the authors' names and never their email", async () => {
    httpDoubles.projectCommentsCursor.toArray.mockResolvedValue([
      {
        _id: "comment-2",
        project: "project-http",
        message: "Second",
        createdBy: { _id: "other-user" },
      },
      {
        _id: "comment-1",
        project: "project-http",
        message: "First",
        createdBy: { _id: "owner-user" },
      },
    ]);
    httpDoubles.usersCursor.toArray.mockResolvedValue([
      { _id: "owner-user", name: "Olivia Owner", email: "owner@example.com" },
      { _id: "other-user", name: "Otto Other", email: "other@example.com" },
    ]);

    const response = await context.request
      .get("/api/projects/project-http/comments")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.map(({ createdBy }) => createdBy)).toEqual([
      { _id: "other-user", name: "Otto Other" },
      { _id: "owner-user", name: "Olivia Owner" },
    ]);
    expect(response.text).not.toContain("@example.com");
  });

  it("returns the commenter's name from a new comment", async () => {
    Object.assign(scenario.users.get("owner-user"), { name: "Olivia Owner" });

    const response = await context.request
      .post("/api/projects/project-http/comments")
      .set("user-token", userToken("owner-user"))
      .send({ message: "Looks good" });

    expect(response.status).toBe(200);
    expect(response.body.createdBy).toEqual({
      _id: "owner-user",
      name: "Olivia Owner",
    });
    expect(
      httpDoubles.projectComments.insertOne.mock.calls[0][0].createdBy
    ).toEqual({ _id: "owner-user" });
  });
});
