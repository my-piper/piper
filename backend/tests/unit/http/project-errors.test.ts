import { history, httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it, vi } from "vitest";

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  context = await createHttpApp([() => import("api/projects")]);
});

const TIMEOUT = {
  node: "summarize",
  nodeTitle: "Summarize",
  signature: "Timeout after <n>s",
};

// a failed Launch of the Project, in the last 24 hours
function failed(_id: string, changes: object = {}) {
  return {
    _id,
    project: { _id: "project-http" },
    status: "error",
    launchedAt: new Date("2026-01-01T12:00:00.000Z"),
    failures: [{ node: "a", signature: "boom", message: "boom" }],
    ...changes,
  };
}

describe("a Project's Error Groups", () => {
  it("answers the groups of the last 24 hours with the failed Launches they come from", async () => {
    history.seed(
      failed("first", {
        launchedAt: new Date("2026-01-01T10:00:00.000Z"),
        calledVia: "api",
        failures: [{ ...TIMEOUT, message: "Timeout after 10s" }],
      }),
      failed("second", {
        launchedAt: new Date("2026-01-01T11:00:00.000Z"),
        parent: "parent1",
        // twice in one Launch: counted once
        failures: [
          { ...TIMEOUT, message: "Timeout after 20s" },
          { ...TIMEOUT, message: "Timeout after 21s" },
        ],
      }),
      failed("latest", {
        launchedAt: new Date("2026-01-02T02:00:00.000Z"),
        calledVia: "api",
        failures: [{ ...TIMEOUT, message: "Timeout after 30s" }],
      }),
      // stored before failures were: its errors, with no Node
      failed("abandoned", {
        failures: undefined,
        errors: ["The launch was abandoned"],
      }),
      failed("silent", { failures: [] }),
      // none of these count
      failed("too-old", { launchedAt: new Date("2026-01-01T03:59:59.000Z") }),
      failed("other-project", { project: { _id: "project-other" } }),
      failed("interrupted", { status: "interrupted" }),
      failed("done", { status: "done" })
    );

    const response = await context.request
      .get("/api/projects/project-http/errors")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      keepDays: 7,
      since: "2026-01-01T04:00:00.000Z",
      failedLaunches: 5,
      groups: [
        {
          node: "summarize",
          nodeTitle: "Summarize",
          signature: "Timeout after <n>s",
          kind: "app",
          sample: "Timeout after 30s",
          summary: "Timeout after 30s",
          launches: 3,
          firstSeen: "2026-01-01T10:00:00.000Z",
          lastSeen: "2026-01-02T02:00:00.000Z",
          origins: ["api", "child"],
        },
        {
          node: "",
          signature: "The launch was abandoned",
          kind: "app",
          sample: "The launch was abandoned",
          summary: "The launch was abandoned",
          launches: 1,
          firstSeen: "2026-01-01T12:00:00.000Z",
          lastSeen: "2026-01-01T12:00:00.000Z",
          origins: ["ui"],
        },
      ],
    });
  });

  it("counts a Launch in several groups once, in the read of the groups", async () => {
    history.seed(
      failed("both", {
        failures: [
          { node: "a", signature: "boom", message: "boom" },
          { node: "b", signature: "bang", message: "bang" },
        ],
      })
    );
    const errorGroups = vi.spyOn(history, "errorGroups");

    const response = await context.request
      .get("/api/projects/project-http/errors")
      .set("user-token", userToken());

    expect(response.body.failedLaunches).toBe(1);
    expect(response.body.groups).toMatchObject([
      { node: "a", launches: 1 },
      { node: "b", launches: 1 },
    ]);
    expect(errorGroups).toHaveBeenCalledOnce();
  });

  it("answers no groups and no failed Launches for a quiet period", async () => {
    const response = await context.request
      .get("/api/projects/project-http/errors")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ failedLaunches: 0, groups: [] });
  });

  it.each([
    { origin: "direct", launches: 1 },
    { origin: "called", launches: 2 },
    { origin: "all", launches: 3 },
  ])("counts the $origin failed Launches", async ({ origin, launches }) => {
    const first = new Date("2025-12-27T00:00:00.000Z");
    history.seed(
      failed("top", { launchedAt: first }),
      failed("child-1", { launchedAt: first, parent: "parent1" }),
      failed("child-2", { launchedAt: first, parent: "parent1" }),
      failed("too-old", { launchedAt: new Date(first.getTime() - 1) }),
      failed("child-too-old", {
        launchedAt: new Date(first.getTime() - 1),
        parent: "parent1",
      })
    );

    const response = await context.request
      .get(`/api/projects/project-http/errors?period=7d&origin=${origin}`)
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.failedLaunches).toBe(launches);
    expect(response.body.groups).toMatchObject([{ launches }]);
  });

  it("refuses a period longer than the Launch retention", async () => {
    httpDoubles.settings.findOne.mockImplementation(async ({ _id }) =>
      _id === "launches" ? { _id, keepDays: 3 } : null
    );
    const errorGroups = vi.spyOn(history, "errorGroups");

    const response = await context.request
      .get("/api/projects/project-http/errors?period=7d")
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      message:
        "Launches are kept for 3 days: choose a period of at most 3 days",
      details: { code: "period_exceeds_retention", keepDays: 3 },
    });
    expect(errorGroups).not.toHaveBeenCalled();
  });

  it.each([{ query: "period=1y" }, { query: "origin=mine" }])(
    "rejects $query",
    async ({ query }) => {
      const errorGroups = vi.spyOn(history, "errorGroups");

      const response = await context.request
        .get(`/api/projects/project-http/errors?${query}`)
        .set("user-token", userToken());

      expect(response.status).toBe(400);
      expect(errorGroups).not.toHaveBeenCalled();
    }
  );
});
