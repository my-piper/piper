import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { httpUserFixture, userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it, vi } from "vitest";

const LAUNCH_ID = "launch0001";

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  // Outside UTC, so a local-time reading of the ClickHouse dates would show.
  vi.stubEnv("TZ", "Europe/Berlin");
  const scenario = httpScenario();
  scenario.users.set("launcher-user", httpUserFixture("launcher-user"));
  httpDoubles.launches.findOne.mockResolvedValue({
    _id: LAUNCH_ID,
    launchedBy: { _id: "launcher-user" },
    project: { _id: "project-http", createdBy: { _id: "owner-user" } },
  });
  context = await createHttpApp([
    () => import("api/launches"),
    () => import("api/messages"),
  ]);
});

describe("ClickHouse dates over HTTP", () => {
  it("answers the finished metric with its date as ISO 8601 UTC", async () => {
    httpDoubles.clickhouse.query.mockResolvedValue({
      json: async () => [
        {
          launch: LAUNCH_ID,
          finishedAt: "2026-11-27 10:01:46",
          fromStart: 106,
        },
      ],
    });

    const response = await context.request
      .get(`/api/launches/${LAUNCH_ID}/metrics/finished`)
      .set({ "user-token": userToken("launcher-user") });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      launch: LAUNCH_ID,
      finishedAt: "2026-11-27T10:01:46.000Z",
      fromStart: 106,
    });
  });

  it("answers the output metrics with their dates as ISO 8601 UTC", async () => {
    httpDoubles.clickhouse.query.mockResolvedValue({
      json: async () => [
        {
          launch: LAUNCH_ID,
          output: "image",
          filledAt: "2026-11-27 10:01:46",
          fromStart: 106,
        },
      ],
    });

    const response = await context.request
      .get(`/api/launches/${LAUNCH_ID}/metrics/outputs`)
      .set({ "user-token": userToken("launcher-user") });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      image: expect.objectContaining({
        filledAt: "2026-11-27T10:01:46.000Z",
      }),
    });
  });

  it("answers pipeline messages with their dates as ISO 8601 UTC", async () => {
    httpDoubles.clickhouse.query.mockResolvedValue({
      json: async () => [
        {
          createdAt: "2026-11-27 10:01:46",
          project: "project-http",
          launch: LAUNCH_ID,
          node: "echo_node",
          type: "info",
          message: "hello",
        },
      ],
    });

    const response = await context.request
      .get("/api/pipeline-messages")
      .query({ launch: LAUNCH_ID })
      .set({ "user-token": userToken("launcher-user") });

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      expect.objectContaining({
        launch: LAUNCH_ID,
        createdAt: "2026-11-27T10:01:46.000Z",
      }),
    ]);
  });
});
