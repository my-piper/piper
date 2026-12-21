import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  // $facet answers one document, even for no Launches
  httpDoubles.launchesAggregation.toArray.mockResolvedValue([
    { failed: [], rows: [] },
  ]);
  context = await createHttpApp([() => import("api/projects")]);
});

type Stage = { $match?: object; $facet?: Record<string, object[]> };

// the stages of the Error Groups aggregation
function stages(): Stage[] {
  const [[pipeline]] = httpDoubles.launches.aggregate.mock.calls;
  return pipeline as Stage[];
}

// its `$match` stage
function matched() {
  return stages()[0].$match;
}

describe("a Project's Error Groups", () => {
  it("answers the groups of the last 24 hours with the failed Launches they come from", async () => {
    httpDoubles.launchesAggregation.toArray.mockResolvedValue([
      {
        failed: [{ count: 5 }],
        rows: [
          {
            _id: {
              node: "summarize",
              signature: "Timeout after <n>s",
              kind: "app",
            },
            launches: 3,
            firstSeen: new Date("2026-01-01T10:00:00.000Z"),
            lastSeen: new Date("2026-01-02T02:00:00.000Z"),
            latest: { message: "Timeout after 30s", nodeTitle: "Summarize" },
            origins: ["child", "api"],
          },
          {
            _id: {
              node: "",
              signature: "The launch was abandoned",
              kind: "app",
            },
            launches: 1,
            firstSeen: new Date("2026-01-01T12:00:00.000Z"),
            lastSeen: new Date("2026-01-01T12:00:00.000Z"),
            latest: { message: "The launch was abandoned", nodeTitle: null },
            origins: ["ui"],
          },
        ],
      },
    ]);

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
    expect(matched()).toEqual({
      "project._id": "project-http",
      status: "error",
      launchedAt: { $gte: new Date("2026-01-01T04:00:00.000Z") },
    });
  });

  it("counts the failed Launches in the read of the groups", async () => {
    await context.request
      .get("/api/projects/project-http/errors")
      .set("user-token", userToken());

    // one read: the count and the groups facet the same $match
    expect(httpDoubles.launches.aggregate).toHaveBeenCalledTimes(1);
    expect(httpDoubles.launches.countDocuments).not.toHaveBeenCalled();
    expect(stages()).toHaveLength(2);
    expect(stages()[1].$facet?.failed).toEqual([{ $count: "count" }]);
  });

  it("answers no groups and no failed Launches for a quiet period", async () => {
    const response = await context.request
      .get("/api/projects/project-http/errors")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ failedLaunches: 0, groups: [] });
  });

  it.each([
    { origin: "direct", parent: { parent: null } },
    { origin: "called", parent: { parent: { $ne: null } } },
    { origin: "all", parent: {} },
  ])("counts the $origin failed Launches", async ({ origin, parent }) => {
    const response = await context.request
      .get(`/api/projects/project-http/errors?period=7d&origin=${origin}`)
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(matched()).toEqual({
      "project._id": "project-http",
      status: "error",
      launchedAt: { $gte: new Date("2025-12-27T00:00:00.000Z") },
      ...parent,
    });
  });

  it("refuses a period longer than the Launch retention", async () => {
    httpDoubles.settings.findOne.mockImplementation(async ({ _id }) =>
      _id === "launches" ? { _id, keepDays: 3 } : null
    );

    const response = await context.request
      .get("/api/projects/project-http/errors?period=7d")
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      message:
        "Launches are kept for 3 days: choose a period of at most 3 days",
      details: { code: "period_exceeds_retention", keepDays: 3 },
    });
    expect(httpDoubles.launches.aggregate).not.toHaveBeenCalled();
  });

  it.each([{ query: "period=1y" }, { query: "origin=mine" }])(
    "rejects $query",
    async ({ query }) => {
      const response = await context.request
        .get(`/api/projects/project-http/errors?${query}`)
        .set("user-token", userToken());

      expect(response.status).toBe(400);
      expect(httpDoubles.launches.aggregate).not.toHaveBeenCalled();
    }
  );
});
