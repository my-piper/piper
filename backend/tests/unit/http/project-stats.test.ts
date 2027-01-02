import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

const rows = (...rowsByQuery: object[][]) => {
  for (const result of rowsByQuery) {
    httpDoubles.clickhouse.query.mockResolvedValueOnce({
      json: async () => result,
    });
  }
};

beforeEach(async () => {
  scenario = httpScenario();
  context = await createHttpApp([
    () => import("api/projects/stats/list-projects-stats"),
    () => import("api/projects/stats/get-project-stats"),
    () => import("api/projects/stats/get-project-calls"),
  ]);
});

describe("project stats", () => {
  it("converts ClickHouse rows of a project with runs", async () => {
    rows(
      [
        {
          total: "10",
          ran: "8",
          succeeded: "8",
          failed: "1",
          interrupted: "1",
          totalDurationMs: "5000",
          totalQueuedMs: "250",
          longestMs: "1200",
          quantiles: [510.4, "950.6"],
          lastRunAt: "1735689600000",
        },
      ],
      [
        {
          bucket: "2025-01-01",
          total: "4",
          ran: "4",
          succeeded: "3",
          failed: "1",
          interrupted: "0",
          totalDurationMs: "2001",
        },
        {
          bucket: "2025-01-02",
          total: "0",
          ran: "0",
          succeeded: "0",
          failed: "0",
          interrupted: "0",
          totalDurationMs: "0",
        },
      ],
      [
        {
          node: "node-a",
          total: "7",
          failed: "2",
          avgDurationMs: 120.6,
          p95DurationMs: "300.2",
          avgWaitMs: null,
        },
      ]
    );

    const response = await context.request
      .get("/api/projects/project-http/stats")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      period: "30d",
      runs: 10,
      succeeded: 8,
      failed: 1,
      interrupted: 1,
      successRate: 0.8,
      avgDurationMs: 625,
      lastRunAt: "2025-01-01T00:00:00.000Z",
      p50DurationMs: 510,
      p95DurationMs: 951,
      maxDurationMs: 1200,
      avgQueuedMs: 25,
      sla: null,
      slaBreaches: [],
      daily: [
        {
          day: "2025-01-01",
          succeeded: 3,
          failed: 1,
          interrupted: 0,
          avgDurationMs: 500,
          slaBreaches: 0,
        },
        {
          day: "2025-01-02",
          succeeded: 0,
          failed: 0,
          interrupted: 0,
          avgDurationMs: null,
          slaBreaches: 0,
        },
      ],
      hourly: [],
      nodes: [
        {
          node: "node-a",
          runs: 7,
          failed: 2,
          avgDurationMs: 121,
          p95DurationMs: 300,
          avgWaitMs: 0,
        },
      ],
    });
  });

  it("splits the last 24 hours per hour", async () => {
    rows(
      [
        {
          total: "3",
          ran: "3",
          succeeded: "2",
          failed: "1",
          interrupted: "0",
          totalDurationMs: "3000",
          totalQueuedMs: "0",
          longestMs: "1500",
          quantiles: [1000, 1500],
          lastRunAt: "1735693200000",
        },
      ],
      [
        {
          bucket: "1735689600000",
          total: "2",
          ran: "2",
          succeeded: "1",
          failed: "1",
          interrupted: "0",
          totalDurationMs: "2001",
        },
        {
          bucket: 1735693200000,
          total: "1",
          ran: "1",
          succeeded: "1",
          failed: "0",
          interrupted: "0",
          totalDurationMs: "999",
        },
      ],
      []
    );

    const response = await context.request
      .get("/api/projects/project-http/stats")
      .query({ period: "24h" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      period: "24h",
      runs: 3,
      daily: [],
      hourly: [
        {
          hour: "2025-01-01T00:00:00.000Z",
          succeeded: 1,
          failed: 1,
          interrupted: 0,
          avgDurationMs: 1001,
        },
        {
          hour: "2025-01-01T01:00:00.000Z",
          succeeded: 1,
          failed: 0,
          interrupted: 0,
          avgDurationMs: 999,
        },
      ],
    });
  });

  it("returns nulls for a project without runs", async () => {
    rows(
      [
        {
          total: "0",
          ran: "0",
          succeeded: "0",
          failed: "0",
          interrupted: "0",
          totalDurationMs: "0",
          totalQueuedMs: "0",
          longestMs: "0",
          quantiles: [NaN, null],
          lastRunAt: null,
        },
      ],
      [],
      []
    );

    const response = await context.request
      .get("/api/projects/project-http/stats")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      period: "30d",
      runs: 0,
      succeeded: 0,
      failed: 0,
      interrupted: 0,
      successRate: null,
      avgDurationMs: null,
      lastRunAt: null,
      p50DurationMs: null,
      p95DurationMs: null,
      maxDurationMs: null,
      avgQueuedMs: null,
      sla: null,
      slaBreaches: [],
      daily: [],
      hourly: [],
      nodes: [],
    });
  });

  it("returns an empty summary when ClickHouse has no summary row", async () => {
    rows([], [], []);

    const response = await context.request
      .get("/api/projects/project-http/stats")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      period: "30d",
      runs: 0,
      successRate: null,
      lastRunAt: null,
      daily: [],
      nodes: [],
    });
  });

  it.each([
    { query: {}, period: "30d", span: 30 },
    { query: { period: "24h" }, period: "24h", span: 24 },
    { query: { period: "3d" }, period: "3d", span: 3 },
    { query: { period: "7d" }, period: "7d", span: 7 },
    { query: { period: "30d" }, period: "30d", span: 30 },
    { query: { period: "90d" }, period: "90d", span: 90 },
  ])("queries $period for $query", async ({ query, period, span }) => {
    rows([], [], []);

    const response = await context.request
      .get("/api/projects/project-http/stats")
      .query(query)
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.period).toBe(period);
    expect(httpDoubles.clickhouse.query).toHaveBeenCalledTimes(3);
    expect(
      httpDoubles.clickhouse.query.mock.calls.map(([call]) => ({
        format: call.format,
        params: call.query_params,
      }))
    ).toEqual([
      {
        format: "JSONEachRow",
        params: { project: "project-http", slaMs: 0, span },
      },
      {
        format: "JSONEachRow",
        params: { project: "project-http", slaMs: 0, span },
      },
      {
        format: "JSONEachRow",
        params: { project: "project-http", caller: "project-http:", span },
      },
    ]);
  });

  it.each(["14d", "7", "1h", "abc", "-7d"])(
    "rejects period=%s without querying ClickHouse",
    async (period) => {
      const response = await context.request
        .get("/api/projects/project-http/stats")
        .query({ period })
        .set("user-token", userToken());

      expect(response.status).toBe(400);
      expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
    }
  );

  it("answers the SLA and its breaches of a project with one (#1180)", async () => {
    Object.assign(scenario.project, { slaSeconds: 120 });
    rows(
      [{ total: "3", succeeded: "3", judged: "2", breaches: "1" }],
      [{ bucket: "2025-01-01", total: "3", succeeded: "3", breaches: "1" }],
      [],
      [
        {
          launch: "launch-a",
          deploy: "owner/api",
          launchedAtMs: "1735689600000",
          durationMs: "190000",
        },
      ]
    );

    const response = await context.request
      .get("/api/projects/project-http/stats")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      sla: { seconds: 120, launches: 2, breaches: 1 },
      daily: [{ day: "2025-01-01", slaBreaches: 1 }],
      slaBreaches: [
        {
          launch: "launch-a",
          deploy: "owner/api",
          launchedAt: "2025-01-01T00:00:00.000Z",
          durationMs: 190000,
        },
      ],
    });
    expect(
      httpDoubles.clickhouse.query.mock.calls[0][0].query_params.slaMs
    ).toBe(120000);
  });

  it("looks the project up by id with a minimal projection", async () => {
    rows([], [], []);

    await context.request
      .get("/api/projects/project-http/stats")
      .set("user-token", userToken());

    expect(httpDoubles.projects.findOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "project-http" },
      {
        projection: {
          _id: 1,
          slaSeconds: 1,
          createdBy: 1,
          team: 1,
          lock: 1,
          archive: 1,
        },
      }
    );
  });

  it.each(["owner-user", "admin-user"])(
    "lets %s read stats of a project",
    async (user) => {
      rows([], [], []);

      const response = await context.request
        .get("/api/projects/project-http/stats")
        .set("user-token", userToken(user));

      expect(response.status).toBe(200);
      expect(httpDoubles.clickhouse.query).toHaveBeenCalledTimes(3);
    }
  );

  it.each(["other-user", "editor-user"])(
    "hides stats of a project from %s as not found",
    async (user) => {
      const response = await context.request
        .get("/api/projects/project-http/stats")
        .set("user-token", userToken(user));

      expect(response.status).toBe(404);
      expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
    }
  );

  it("returns 404 for a missing project", async () => {
    httpDoubles.projects.findOne.mockResolvedValue(null);

    const response = await context.request
      .get("/api/projects/missing/stats")
      .set("user-token", userToken());

    expect(response.status).toBe(404);
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });

  it("rejects anonymous requests before accessing storage", async () => {
    const response = await context.request.get(
      "/api/projects/project-http/stats"
    );

    expect(response.status).toBe(401);
    expect(response.text).toBe("You aren't logged");
    expect(httpDoubles.projects.findOne).not.toHaveBeenCalled();
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });
});

describe("projects runs summary", () => {
  const summaryRow = {
    project: "project-a",
    total: "4",
    ran: "4",
    succeeded: "3",
    failed: "1",
    interrupted: "0",
    totalDurationMs: "1001",
    totalQueuedMs: "10",
    longestMs: "500",
    quantiles: [1, 2],
    lastRunAt: "1735689600000",
  };

  it("converts rows and keeps only the projects the user may open", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "project-a" },
      { _id: "project-b" },
    ]);
    rows([
      summaryRow,
      {
        ...summaryRow,
        project: "project-b",
        total: "0",
        ran: "0",
        succeeded: "0",
        failed: "0",
        totalDurationMs: "0",
        lastRunAt: "0",
      },
    ]);

    const response = await context.request
      .get("/api/projects/stats")
      .query({ projects: ["project-a", "project-b", "project-c"] })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      {
        project: "project-a",
        runs: 4,
        succeeded: 3,
        failed: 1,
        interrupted: 0,
        successRate: 0.75,
        avgDurationMs: 250,
        p95DurationMs: 2,
        lastRunAt: "2025-01-01T00:00:00.000Z",
        sla: null,
      },
      {
        project: "project-b",
        runs: 0,
        succeeded: 0,
        failed: 0,
        interrupted: 0,
        successRate: null,
        avgDurationMs: null,
        p95DurationMs: null,
        lastRunAt: null,
        sla: null,
      },
    ]);
    expect(httpDoubles.projects.find).toHaveBeenCalledExactlyOnceWith(
      {
        _id: { $in: ["project-a", "project-b", "project-c"] },
        $or: [{ "createdBy._id": "owner-user" }, { "team._id": { $in: [] } }],
      },
      { projection: { _id: 1, slaSeconds: 1 } }
    );
  });

  it("passes only visible ids and the default period to ClickHouse", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "project-a" },
    ]);
    rows([]);

    await context.request
      .get("/api/projects/stats")
      .query({ projects: ["project-a", "project-secret"] })
      .set("user-token", userToken());

    expect(httpDoubles.clickhouse.query).toHaveBeenCalledOnce();
    expect(httpDoubles.clickhouse.query.mock.calls[0][0]).toMatchObject({
      format: "JSONEachRow",
      query_params: { projects: ["project-a"], slasMs: [0], span: 30 },
    });
  });

  it("accepts a single project id and a custom period", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "project-a" },
    ]);
    rows([]);

    await context.request
      .get("/api/projects/stats")
      .query({ projects: "project-a", period: "90d" })
      .set("user-token", userToken());

    expect(httpDoubles.clickhouse.query.mock.calls[0][0].query_params).toEqual({
      projects: ["project-a"],
      slasMs: [0],
      span: 90,
    });
  });

  it("returns an empty list when no requested project is visible", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([]);

    const response = await context.request
      .get("/api/projects/stats")
      .query({ projects: ["project-secret"] })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });

  it("short-circuits an empty projects list without querying", async () => {
    const response = await context.request
      .get("/api/projects/stats")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
    expect(httpDoubles.projects.find).not.toHaveBeenCalled();
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });

  it("is routed before the project id route", async () => {
    const response = await context.request
      .get("/api/projects/stats")
      .set("user-token", userToken());

    expect(response.body).toEqual([]);
    expect(httpDoubles.projects.findOne).not.toHaveBeenCalled();
  });

  it.each([
    { name: "an unsupported period", query: { projects: "a", period: "14d" } },
    {
      name: "more than 100 projects",
      query: { projects: Array.from({ length: 101 }, (_, i) => `p${i}`) },
    },
  ])("rejects $name before querying", async ({ query }) => {
    const response = await context.request
      .get("/api/projects/stats")
      .query(query)
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.find).not.toHaveBeenCalled();
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });

  it("rejects anonymous requests", async () => {
    const response = await context.request
      .get("/api/projects/stats")
      .query({ projects: "project-a" });

    expect(response.status).toBe(401);
    expect(httpDoubles.projects.find).not.toHaveBeenCalled();
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });
});

describe("project calls", () => {
  const callRow = {
    hop: "project-http:call_c",
    callingNode: "call_c",
    calledDeploy: "team/c",
    calledPipeline: "Child",
    projects: ["project-child"],
    total: "3",
    succeeded: "2",
    failed: "1",
    interrupted: "0",
    avgDurationMs: 2000.4,
    p95DurationMs: "2900.6",
    avgQueuedMs: 200,
  };

  it("converts the calls of the project's own nodes", async () => {
    rows([callRow]);
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "project-child", createdBy: { _id: "owner-user" } },
    ]);

    const response = await context.request
      .get("/api/projects/project-http/stats/calls")
      .query({ period: "7d" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      period: "7d",
      nodes: [],
      calls: [
        {
          hop: "project-http:call_c",
          node: "call_c",
          deploy: "team/c",
          pipeline: "Child",
          calls: 3,
          succeeded: 2,
          failed: 1,
          interrupted: 0,
          avgDurationMs: 2000,
          p95DurationMs: 2901,
          avgQueuedMs: 200,
          locked: false,
        },
      ],
    });
    expect(httpDoubles.clickhouse.query.mock.calls[0][0].query_params).toEqual({
      caller: "project-http:",
      span: 7,
    });
  });

  it("locks a call into a project the viewer can't open", async () => {
    rows([callRow]);
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "project-child", createdBy: { _id: "other-user" } },
    ]);

    const response = await context.request
      .get("/api/projects/project-http/stats/calls")
      .set("user-token", userToken());

    expect(response.body.calls[0].locked).toBe(true);
  });

  it.each([
    { name: "a hop without a node", path: "project-http" },
    {
      name: "a path deeper than child launches go",
      path: ["a:1", "b:2", "c:3", "d:4"],
    },
  ])("rejects $name without querying ClickHouse", async ({ path }) => {
    const response = await context.request
      .get("/api/projects/project-http/stats/calls")
      .query({ path })
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });

  it("rejects a path that starts in another project", async () => {
    const response = await context.request
      .get("/api/projects/project-http/stats/calls")
      .query({ path: "project-other:node" })
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });

  it("hides calls of a project from other-user as not found", async () => {
    const response = await context.request
      .get("/api/projects/project-http/stats/calls")
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(404);
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });

  it("rejects anonymous requests", async () => {
    const response = await context.request.get(
      "/api/projects/project-http/stats/calls"
    );

    expect(response.status).toBe(401);
  });
});
