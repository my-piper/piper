import { history, httpDoubles, liveState } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { HTTP_TEST_TIME, userToken } from "../../fixtures/http";
import { launchFixture } from "../../fixtures/launch";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
    history.seed(stored("launch-a"), stored("launch-b"));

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
    history.seed(
      stored("launch-live"),
      {
        ...stored("launch-old"),
        status: "interrupted",
        interruptCause: "user",
      },
      { ...stored("launch-older"), status: "interrupted" },
      stored("launch-failed")
    );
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
  });
});

describe("GET /api/launches with a status", () => {
  it.each([{ status: "done" }, { status: "error" }, { status: "interrupted" }])(
    "filters an ended status $status in the stored launches",
    async ({ status }) => {
      history.seed(
        ...["done", "error", "interrupted", undefined].map((ended) => ({
          ...stored(`launch-${ended}`),
          status: ended,
        }))
      );

      const response = await context.request
        .get("/api/launches")
        .query({ status })
        .set("user-token", userToken());

      expect(response.status).toBe(200);
      expect(response.body.map(({ _id }) => _id)).toEqual([`launch-${status}`]);
    }
  );

  it("lists launches of any status when none is given", async () => {
    history.seed({ ...stored("launch-done"), status: "done" });
    history.seed(stored("launch-stalled"));

    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.map(({ _id }) => _id)).toEqual([
      "launch-done",
      "launch-stalled",
    ]);
  });

  it("rejects an unknown status", async () => {
    const read = vi.spyOn(history, "list");

    const response = await context.request
      .get("/api/launches")
      .query({ status: "bogus" })
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(read).not.toHaveBeenCalled();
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
      history.seed(
        stored("launch-run"),
        stored("launch-stalled"),
        stored("launch-done"),
        { ...stored("launch-ended"), status: "error" }
      );

      const response = await context.request
        .get("/api/launches")
        .query({ status })
        .set("user-token", userToken());

      expect(response.status).toBe(200);
      expect(response.body.map(({ _id }) => _id)).toEqual([kept]);
      expect(response.body[0].status).toBe(status);
    }
  );
});

describe("GET /api/launches/status", () => {
  it("answers the status of the asked launches the user may see", async () => {
    await running("launch-a");
    await liveState.markRunRecorded("launch-b", "done");
    history.seed(stored("launch-a"), stored("launch-b"), {
      ...stored("launch-hidden"),
      launchedBy: { _id: "other-user" },
      project: null,
    });
    const read = vi.spyOn(history, "read");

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
    // only a launch the filter hid is loaded, in case its parent is readable
    expect(read).toHaveBeenCalledExactlyOnceWith(
      "launch-hidden",
      expect.anything()
    );
  });

  it("answers an empty list when no launch is asked for", async () => {
    const read = vi.spyOn(history, "readMany");

    const response = await context.request
      .get("/api/launches/status")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "more than 100 launches",
      ids: Array.from({ length: 101 }, (_, i) => `launch-${i}`).join(","),
    },
    { name: "an id with spaces", ids: "launch-a,launch b" },
  ])("rejects $name", async ({ ids }) => {
    const read = vi.spyOn(history, "readMany");

    const response = await context.request
      .get("/api/launches/status")
      .query({ ids })
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(read).not.toHaveBeenCalled();
  });

  it("refuses an anonymous user", async () => {
    const read = vi.spyOn(history, "readMany");

    const response = await context.request
      .get("/api/launches/status")
      .query({ ids: "launch-a" });

    expect(response.status).toBe(401);
    expect(read).not.toHaveBeenCalled();
  });
});

describe("GET /api/launches of an Error Group", () => {
  it.each([
    {
      query: "failedNode=summarize&signature=Timeout%20after%20%3Cn%3Es",
      failures: [{ node: "summarize", signature: "Timeout after <n>s" }],
      others: [
        { node: "other", signature: "Timeout after <n>s" },
        { node: "summarize", signature: "boom" },
      ],
    },
    {
      query: "failedNode=&signature=The%20launch%20was%20abandoned",
      failures: [{ node: "", signature: "The launch was abandoned" }],
      others: [
        { node: "a", signature: "The launch was abandoned" },
        { node: "", signature: "boom" },
      ],
    },
    {
      query: "failedNode=a&signature=Bad%20input&kind=user",
      failures: [{ node: "a", signature: "Bad input", kind: "user" }],
      others: [
        { node: "a", signature: "Bad input", kind: "app" },
        { node: "a", signature: "Bad input" },
      ],
    },
    {
      query: "failedNode=a&signature=boom&kind=app",
      failures: [
        { node: "a", signature: "boom", kind: "app" },
        // stored before kinds were kept
        { node: "a", signature: "boom" },
      ],
      others: [{ node: "a", signature: "boom", kind: "user" }],
    },
  ])(
    "lists the launches with one failure of $query",
    async ({ query, failures, others }) => {
      const failed = (name: string, ...failures: object[]) => ({
        ...stored(`launch-${name}`),
        status: "error",
        failures,
      });
      history.seed(
        ...failures.map((failure, i) => failed(`match-${i}`, failure)),
        ...others.map((failure, i) => failed(`other-${i}`, failure)),
        // each field matches, but not in one failure
        failed("split", ...others),
        { ...failed("done", failures[0]), status: "done" }
      );

      const response = await context.request
        .get(`/api/launches?status=error&${query}`)
        .set("user-token", userToken());

      expect(response.status).toBe(200);
      expect(response.body.map(({ _id }) => _id)).toEqual(
        failures.map((_, i) => `launch-match-${i}`)
      );
    }
  );

  it.each([
    { query: `signature=${"x".repeat(201)}` },
    { query: "failedNode=two%20words" },
    { query: "kind=system" },
  ])("rejects $query", async ({ query }) => {
    const read = vi.spyOn(history, "list");

    const response = await context.request
      .get(`/api/launches?${query}`)
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(read).not.toHaveBeenCalled();
  });
});
