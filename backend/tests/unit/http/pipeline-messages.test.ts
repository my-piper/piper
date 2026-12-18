import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

const LAUNCH_ID = "launch0001";
// 2026-11-27 10:01:46 UTC, and the cursor of its third message
const SECOND = 1795773706;
const CURSOR = Buffer.from(`${SECOND}.3`).toString("base64url");

function row(createdAt: string, node: string) {
  return {
    createdAt,
    project: "project-http",
    launch: LAUNCH_ID,
    node,
    type: "info",
    message: `from ${node}`,
  };
}

/** The query and its parameters the one ClickHouse read was sent. */
function sentQuery(): { query: string; query_params: Record<string, unknown> } {
  expect(httpDoubles.clickhouse.query).toHaveBeenCalledOnce();
  const [{ query, query_params }] = httpDoubles.clickhouse.query.mock.calls[0];
  return { query: query.replace(/\s+/g, " "), query_params };
}

function cursorOf({ cursor }: { cursor: string }) {
  return Buffer.from(cursor, "base64url").toString();
}

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  httpDoubles.launches.findOne.mockResolvedValue({
    _id: LAUNCH_ID,
    launchedBy: { _id: "owner-user" },
    project: { _id: "project-http", createdBy: { _id: "owner-user" } },
  });
  context = await createHttpApp([() => import("api/messages")]);
});

// ADR 0028, with an opaque cursor: `pipeline_messages` has no ID
describe("pipeline messages paging", () => {
  it("reads the first page newest first in one total order, 50 by default", async () => {
    const response = await context.request
      .get("/api/pipeline-messages")
      .query({ launch: LAUNCH_ID })
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(200);
    expect(sentQuery()).toEqual({
      query:
        "SELECT createdAt, project, launch, node, type, message" +
        " FROM pipeline_messages WHERE launch = {launch: String}" +
        " ORDER BY createdAt DESC, launch, node, type, message" +
        " LIMIT {limit: UInt32}",
      query_params: { launch: LAUNCH_ID, limit: 50 },
    });
  });

  it("reads every message for an admin without a filter", async () => {
    const response = await context.request
      .get("/api/pipeline-messages")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(sentQuery()).toEqual({
      query:
        "SELECT createdAt, project, launch, node, type, message" +
        " FROM pipeline_messages" +
        " ORDER BY createdAt DESC, launch, node, type, message" +
        " LIMIT {limit: UInt32}",
      query_params: { limit: 50 },
    });
  });

  it("reads from the cursor's second on, skipping the messages of it already sent", async () => {
    const response = await context.request
      .get("/api/pipeline-messages")
      .query({ project: "project-http", cursor: CURSOR, limit: "10" })
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(200);
    expect(sentQuery()).toEqual({
      query:
        "SELECT createdAt, project, launch, node, type, message" +
        " FROM pipeline_messages WHERE project = {project: String}" +
        " AND createdAt <= toDateTime({second: UInt32})" +
        " ORDER BY createdAt DESC, launch, node, type, message" +
        " LIMIT {limit: UInt32} OFFSET {sent: UInt32}",
      query_params: {
        project: "project-http",
        second: SECOND,
        sent: 3,
        limit: 10,
      },
    });
  });

  it("gives each message the cursor that reads the page after it", async () => {
    httpDoubles.clickhouse.query.mockResolvedValue({
      json: async () => [
        row("2026-11-27 10:01:46", "a"),
        row("2026-11-27 10:01:46", "b"),
        row("2026-11-27 10:01:45", "c"),
      ],
    });

    const first = await context.request
      .get("/api/pipeline-messages")
      .query({ launch: LAUNCH_ID })
      .set("user-token", userToken("owner-user"));
    const next = await context.request
      .get("/api/pipeline-messages")
      .query({ launch: LAUNCH_ID, cursor: CURSOR })
      .set("user-token", userToken("owner-user"));

    expect(first.status).toBe(200);
    expect(first.body).toEqual([
      { ...row("2026-11-27T10:01:46.000Z", "a"), cursor: expect.any(String) },
      { ...row("2026-11-27T10:01:46.000Z", "b"), cursor: expect.any(String) },
      { ...row("2026-11-27T10:01:45.000Z", "c"), cursor: expect.any(String) },
    ]);
    expect(first.body.map(cursorOf)).toEqual([
      `${SECOND}.1`,
      `${SECOND}.2`,
      `${SECOND - 1}.1`,
    ]);
    // after the third message of SECOND, the next ones of it count on
    expect(next.body.map(cursorOf)).toEqual([
      `${SECOND}.4`,
      `${SECOND}.5`,
      `${SECOND - 1}.1`,
    ]);
  });

  it.each([
    { limit: "1", read: 1 },
    { limit: "100", read: 100 },
  ])(
    "reads $read messages for the page size $limit",
    async ({ limit, read }) => {
      const response = await context.request
        .get("/api/pipeline-messages")
        .query({ launch: LAUNCH_ID, limit })
        .set("user-token", userToken("owner-user"));

      expect(response.status).toBe(200);
      expect(sentQuery().query_params.limit).toBe(read);
    }
  );

  it.each(["0", "-1", "101", "2.5", "many", ""])(
    "rejects the page size %j",
    async (limit) => {
      const response = await context.request
        .get("/api/pipeline-messages")
        .query({ launch: LAUNCH_ID, limit })
        .set("user-token", userToken("owner-user"));

      expect(response.status).toBe(400);
      expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
    }
  );

  it.each([
    "01HZY0000000000000000000AB",
    "MTc5NTc3MzcwNi4w",
    "has space",
    "x".repeat(33),
    Buffer.from("1795773706.1' OR 1=1").toString("base64url"),
  ])("rejects the cursor %s", async (cursor) => {
    const response = await context.request
      .get("/api/pipeline-messages")
      .query({ launch: LAUNCH_ID, cursor })
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(400);
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });

  it("hides the messages of another user's launch, with a cursor too", async () => {
    const response = await context.request
      .get("/api/pipeline-messages")
      .query({ launch: LAUNCH_ID, cursor: CURSOR })
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(404);
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });
});
