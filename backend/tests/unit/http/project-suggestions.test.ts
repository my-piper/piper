import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

const URL = "/api/projects/project-http/suggestions";

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

// ClickHouse quotes 64-bit integers
const row = (overrides: object = {}) => ({
  node: "echo_node",
  type: "regular",
  calls: "340",
  succeeded: "328",
  timeouts: "12",
  p95DurationMs: 19_000.4,
  maxDurationMs: 20_100,
  ...overrides,
});

const answerRows = (...rows: object[]) =>
  httpDoubles.clickhouse.query.mockResolvedValue({ json: async () => rows });

const get = () => context.request.get(URL).set("user-token", userToken());

beforeEach(async () => {
  scenario = httpScenario();
  context = await createHttpApp([() => import("api/projects")]);
});

describe("a Project's suggestions", () => {
  it("suggests more time for a Node without a type, which runs as regular", async () => {
    delete scenario.project.pipeline.nodes.echo_node["execution"];
    answerRows(row());

    const response = await get();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      days: 7,
      suggestions: [
        {
          node: "echo_node",
          current: "regular",
          suggested: "deferred",
          reason: "timeouts",
          currentLimitMs: 20_000,
          suggestedLimitMs: 60_000,
          calls: 340,
          timeouts: 12,
          p95DurationMs: 19_000,
          maxDurationMs: 20_100,
        },
      ],
    });
  });

  it("ignores calls made under another type than the Node has now", async () => {
    Object.assign(scenario.project.pipeline.nodes.echo_node, {
      execution: "deferred",
    });
    answerRows(row());

    const response = await get();

    expect(response.body).toEqual({ days: 7, suggestions: [] });
  });

  it("leaves Deploy Nodes out", async () => {
    Object.assign(scenario.project.pipeline.nodes.echo_node, {
      source: "deploy",
    });

    const response = await get();

    expect(response.body.suggestions).toEqual([]);
    const queried = httpDoubles.clickhouse.query.mock.calls.flatMap(
      ([{ query_params }]) => query_params.nodes
    );
    expect(queried).not.toContain("echo_node");
  });

  it("looks no further back than Launches are kept", async () => {
    httpDoubles.settings.findOne.mockImplementation(async ({ _id }) =>
      _id === "launches" ? { _id, keepDays: 3 } : null
    );

    const response = await get();

    expect(response.body.days).toBe(3);
    expect(httpDoubles.clickhouse.query).toHaveBeenCalledWith(
      expect.objectContaining({
        query_params: expect.objectContaining({
          project: "project-http",
          days: 3,
        }),
      })
    );
  });
});
