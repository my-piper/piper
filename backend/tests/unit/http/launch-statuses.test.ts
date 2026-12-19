import { httpDoubles, liveState } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { HTTP_TEST_TIME, userToken } from "../../fixtures/http";
import { launchFixture } from "../../fixtures/launch";
import { beforeEach, describe, expect, it } from "vitest";

const NOW = HTTP_TEST_TIME.getTime();

// a Launch as the list stores it, started now
function stored(_id: string) {
  return {
    _id,
    launchedBy: { _id: "owner-user" },
    project: { _id: "project-http", createdBy: { _id: "owner-user" } },
    launchedAt: HTTP_TEST_TIME.toISOString(),
    startedAt: HTTP_TEST_TIME.toISOString(),
  };
}

async function running(_id: string) {
  await liveState.create(Object.assign(launchFixture(), { _id }), []);
  await liveState.beat(_id);
}

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  context = await createHttpApp([() => import("api/launches")]);
});

describe("GET /api/launches", () => {
  it("gives each launch its status and how long it stays active", async () => {
    await running("launch-a");
    await liveState.markRunRecorded("launch-b", "error");
    httpDoubles.launchesCursor.toArray.mockResolvedValue([
      stored("launch-a"),
      stored("launch-b"),
    ]);

    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(
      response.body.map(({ _id, status, activeUntil }) => ({
        _id,
        status,
        activeUntil,
      }))
    ).toEqual([
      {
        _id: "launch-a",
        status: "running",
        activeUntil: new Date(NOW + 30_000).toISOString(),
      },
      { _id: "launch-b", status: "error", activeUntil: null },
    ]);
  });
});

describe("the cause of an interrupted launch", () => {
  // one interrupted now, one whose live state expired and one interrupted
  // before causes were kept
  async function interruptedLaunches() {
    await running("launch-live");
    await liveState.interrupt("launch-live", "caller_ended");
    await liveState.markRunRecorded("launch-failed", "error");
    await liveState.interrupt("launch-failed", "failed");
    httpDoubles.launchesCursor.toArray.mockResolvedValue([
      stored("launch-live"),
      {
        ...stored("launch-old"),
        status: "interrupted",
        interruptCause: "user",
      },
      { ...stored("launch-older"), status: "interrupted" },
      stored("launch-failed"),
    ]);
  }

  const EXPECTED = [
    {
      _id: "launch-live",
      status: "interrupted",
      interruptCause: "caller_ended",
    },
    { _id: "launch-old", status: "interrupted", interruptCause: "user" },
    { _id: "launch-older", status: "interrupted" },
    { _id: "launch-failed", status: "error" },
  ];

  it("comes with each interrupted launch of GET /api/launches", async () => {
    await interruptedLaunches();

    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(
      response.body.map(({ _id, status, interruptCause }) => ({
        _id,
        status,
        ...(interruptCause !== undefined && { interruptCause }),
      }))
    ).toEqual(EXPECTED);
    expect(httpDoubles.launches.find.mock.calls[0][1].projection).toMatchObject(
      { status: 1, interruptCause: 1 }
    );
  });

  it("comes with each interrupted launch of GET /api/launches/status", async () => {
    await interruptedLaunches();

    const response = await context.request
      .get("/api/launches/status")
      .query({ ids: EXPECTED.map(({ _id }) => _id).join(",") })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual(
      EXPECTED.map((status) => ({ ...status, activeUntil: null }))
    );
    expect(httpDoubles.launches.find.mock.calls[0][1].projection).toMatchObject(
      { status: 1, interruptCause: 1 }
    );
  });
});

describe("GET /api/launches with a status", () => {
  it.each([{ status: "done" }, { status: "error" }, { status: "interrupted" }])(
    "filters an ended status $status in the stored launches",
    async ({ status }) => {
      httpDoubles.launchesCursor.toArray.mockResolvedValue([]);

      const response = await context.request
        .get("/api/launches")
        .query({ status })
        .set("user-token", userToken());

      expect(response.status).toBe(200);
      expect(httpDoubles.launches.find.mock.calls[0][0]).toMatchObject({
        status,
      });
    }
  );

  it("asks for no status in the stored launches when none is given", async () => {
    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.launches.find.mock.calls[0][0]).not.toHaveProperty(
      "status"
    );
  });

  it("rejects an unknown status", async () => {
    const response = await context.request
      .get("/api/launches")
      .query({ status: "bogus" })
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.launches.find).not.toHaveBeenCalled();
  });

  it.each([
    {
      status: "running",
      kept: "launch-run",
    },
    {
      status: "stalled",
      kept: "launch-stalled",
    },
  ])(
    "keeps only the $status launch among the unfinished ones",
    async ({ status, kept }) => {
      await running("launch-run");
      await liveState.markRunRecorded("launch-done", "done");
      httpDoubles.clickhouse.query.mockResolvedValue({ json: async () => [] });
      httpDoubles.launchesCursor.toArray.mockResolvedValue([
        stored("launch-run"),
        stored("launch-stalled"),
        stored("launch-done"),
      ]);

      const response = await context.request
        .get("/api/launches")
        .query({ status })
        .set("user-token", userToken());

      expect(response.status).toBe(200);
      expect(response.body.map(({ _id }) => _id)).toEqual([kept]);
      expect(response.body[0].status).toBe(status);
      expect(httpDoubles.launches.find.mock.calls[0][0]).toMatchObject({
        status: { $nin: ["done", "error", "interrupted"] },
      });
    }
  );
});

describe("GET /api/launches/status", () => {
  it("answers the status of the asked launches the user may see", async () => {
    await running("launch-a");
    await liveState.markRunRecorded("launch-b", "done");
    httpDoubles.launchesCursor.toArray.mockResolvedValue([
      stored("launch-a"),
      stored("launch-b"),
    ]);

    const response = await context.request
      .get("/api/launches/status")
      .query({ ids: "launch-a,launch-b,launch-hidden" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      {
        _id: "launch-a",
        status: "running",
        activeUntil: new Date(NOW + 30_000).toISOString(),
      },
      { _id: "launch-b", status: "done", activeUntil: null },
    ]);
    expect(httpDoubles.launches.find.mock.calls[0][0]).toMatchObject({
      _id: { $in: ["launch-a", "launch-b", "launch-hidden"] },
      $or: expect.arrayContaining([{ "launchedBy._id": "owner-user" }]),
    });
    // only a launch the filter hid is loaded, in case its parent is readable
    expect(httpDoubles.launches.findOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "launch-hidden" },
      expect.anything()
    );
  });

  it("answers an empty list when no launch is asked for", async () => {
    const response = await context.request
      .get("/api/launches/status")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
    expect(httpDoubles.launches.find).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "more than 100 launches",
      ids: Array.from({ length: 101 }, (_, i) => `launch-${i}`).join(","),
    },
    { name: "an id with spaces", ids: "launch-a,launch b" },
  ])("rejects $name", async ({ ids }) => {
    const response = await context.request
      .get("/api/launches/status")
      .query({ ids })
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.launches.find).not.toHaveBeenCalled();
  });

  it("refuses an anonymous user", async () => {
    const response = await context.request
      .get("/api/launches/status")
      .query({ ids: "launch-a" });

    expect(response.status).toBe(401);
    expect(httpDoubles.launches.find).not.toHaveBeenCalled();
  });
});

describe("GET /api/launches of an Error Group", () => {
  it.each([
    {
      query: "failedNode=summarize&signature=Timeout%20after%20%3Cn%3Es",
      failure: { node: "summarize", signature: "Timeout after <n>s" },
    },
    {
      query: "failedNode=&signature=The%20launch%20was%20abandoned",
      failure: { node: "", signature: "The launch was abandoned" },
    },
    {
      query: "failedNode=a&signature=Bad%20input&kind=user",
      failure: { node: "a", signature: "Bad input", kind: "user" },
    },
    {
      query: "failedNode=a&signature=boom&kind=app",
      failure: { node: "a", signature: "boom", kind: { $in: ["app", null] } },
    },
  ])(
    "reads the launches with one failure of $failure",
    async ({ query, failure }) => {
      const response = await context.request
        .get(`/api/launches?status=error&${query}`)
        .set("user-token", userToken());

      expect(response.status).toBe(200);
      expect(httpDoubles.launches.find.mock.calls[0][0]).toMatchObject({
        status: "error",
        failures: { $elemMatch: failure },
      });
    }
  );

  it.each([
    { query: `signature=${"x".repeat(201)}` },
    { query: "failedNode=two%20words" },
    { query: "kind=system" },
  ])("rejects $query", async ({ query }) => {
    const response = await context.request
      .get(`/api/launches?${query}`)
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.launches.find).not.toHaveBeenCalled();
  });
});
