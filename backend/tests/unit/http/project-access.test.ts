import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

// Every route that reads or changes one Project, so adding a route here is
// enough to put it under the access policy (packages/access, loadProject).
const ROUTES = [
  { method: "get", path: "/api/projects/project-http" },
  { method: "delete", path: "/api/projects/project-http" },
  { method: "get", path: "/api/projects/project-http/summary" },
  { method: "post", path: "/api/projects/project-http/settings", body: {} },
  { method: "patch", path: "/api/projects/project-http/patch/revision-1" },
  {
    method: "post",
    path: "/api/projects/project-http/deploy",
    body: {
      prefix: "other-user",
      slug: "stolen-deploy",
      whatIsChanged: "First version of the API",
    },
  },
  { method: "post", path: "/api/projects/project-http/launch", body: {} },
  { method: "put", path: "/api/projects/project-http/lock" },
  { method: "delete", path: "/api/projects/project-http/lock" },
  { method: "get", path: "/api/projects/project-http/check-node-updates" },
  { method: "get", path: "/api/projects/project-http/stats" },
  { method: "get", path: "/api/projects/project-http/deploys" },
  { method: "get", path: "/api/projects/project-http/comments" },
  {
    method: "post",
    path: "/api/projects/project-http/comments",
    body: { message: "hello" },
  },
  {
    method: "post",
    path: "/api/projects/project-http/assist",
    body: { question: "hello" },
  },
  { method: "get", path: "/api/projects/project-http/assistant/chat" },
  { method: "post", path: "/api/projects/project-http/assistant/clear" },
] as const;

type Route = (typeof ROUTES)[number];

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  context = await createHttpApp([() => import("api/projects")]);
});

function send(route: Route, user: string) {
  const request = context.request[route.method](route.path).set(
    "user-token",
    userToken(user)
  );
  return "body" in route ? request.send(route.body) : request;
}

function untouched() {
  expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  expect(httpDoubles.projects.deleteOne).not.toHaveBeenCalled();
  expect(httpDoubles.deploys.find).not.toHaveBeenCalled();
  expect(httpDoubles.deploys.updateOne).not.toHaveBeenCalled();
  expect(httpDoubles.projectComments.find).not.toHaveBeenCalled();
  expect(httpDoubles.projectComments.insertOne).not.toHaveBeenCalled();
  expect(httpDoubles.chatMessages.find).not.toHaveBeenCalled();
  expect(httpDoubles.chatMessages.deleteMany).not.toHaveBeenCalled();
  expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  expect(httpDoubles.redis.set).not.toHaveBeenCalled();
  expect(httpDoubles.plans.rapid).not.toHaveBeenCalled();
}

describe("Project access", () => {
  it.each(ROUTES)("hides $method $path from another user", async (route) => {
    const response = await send(route, "other-user");

    expect(response.status).toBe(404);
    untouched();
  });

  it.each(ROUTES)(
    "answers $method $path for a missing Project with 404",
    async (route) => {
      httpDoubles.projects.findOne.mockResolvedValue(null);

      const response = await send(route, "owner-user");

      expect(response.status).toBe(404);
      untouched();
    }
  );
});
