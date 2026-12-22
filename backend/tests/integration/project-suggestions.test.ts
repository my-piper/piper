import clickhouse from "app/clickhouse";
import { NodeExecution } from "enums/node-execution";
import { NodeRunResult } from "models/node-run";
import { Pipeline } from "models/pipeline";
import { getProjectSuggestions } from "packages/projects/suggestions";
import { toInstance } from "utils/transform";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createStatsTables, dropStatsTables } from "./clickhouse-tables";

const { loadProject } = vi.hoisted(() => ({ loadProject: vi.fn() }));

vi.mock("packages/access", () => ({ loadProject }));
vi.mock("packages/settings/launch-settings", () => ({
  loadLaunchSettings: async () => ({ keepDays: 30 }),
}));

type Calls = {
  node: string;
  count: number;
  durationMs: number;
  result?: NodeRunResult;
  execution?: NodeExecution;
  // days before now
  ago?: number;
  project?: string;
};

async function insert(groups: Calls[]) {
  await clickhouse.insert({
    table: "node_runs",
    format: "JSONEachRow",
    values: groups.flatMap(({ count, ago, project, result, ...call }) =>
      Array.from({ length: count }, () => ({
        ...call,
        startedAt: new Date(
          Date.now() - (ago ?? 0) * 86_400_000 - 60_000
        ).toISOString(),
        launch: "launch",
        project: project ?? "project-a",
        pipeline: "pipeline",
        launchedBy: "user",
        attempt: 1,
        result: result ?? "done",
        waitMs: 0,
      }))
    ),
    clickhouse_settings: { date_time_input_format: "best_effort" },
  });
}

function useNodes(nodes: Record<string, { execution?: NodeExecution }>) {
  const pipeline = toInstance({ name: "pipeline", nodes }, Pipeline);
  loadProject.mockResolvedValue({ _id: "project-a", pipeline });
}

describe("project suggestions", () => {
  beforeEach(async () => {
    await createStatsTables();
  });

  afterAll(async () => {
    await dropStatsTables();
    await clickhouse.close();
  });

  it("judges each node by its calls, those that need more time first", async () => {
    const { rapid, protracted } = NodeExecution;
    useNodes({
      poller: { execution: protracted },
      untyped: {},
      quick: { execution: rapid },
    });
    await insert([
      // many short polls of one long wait
      {
        node: "poller",
        execution: protracted,
        count: 60,
        durationMs: 400,
        result: "repeat",
      },
      { node: "poller", execution: protracted, count: 60, durationMs: 900 },
      // recorded without a type
      { node: "untyped", count: 30, durationMs: 18_000 },
      { node: "quick", execution: rapid, count: 50, durationMs: 1_000 },
      {
        node: "quick",
        execution: rapid,
        count: 3,
        durationMs: 3_050,
        result: "timeout",
      },
    ]);

    const { days, suggestions } = await getProjectSuggestions(
      null,
      "project-a"
    );

    expect(days).toBe(7);
    expect(suggestions).toEqual([
      expect.objectContaining({
        node: "quick",
        suggested: "regular",
        reason: "timeouts",
        calls: 53,
        timeouts: 3,
      }),
      expect.objectContaining({
        node: "untyped",
        current: "regular",
        suggested: "deferred",
        reason: "near_limit",
        p95DurationMs: 18_000,
      }),
      expect.objectContaining({
        node: "poller",
        suggested: "regular",
        reason: "fast",
        calls: 120,
        maxDurationMs: 900,
      }),
    ]);
  });

  it("counts only the project's recent calls under the current type", async () => {
    const { rapid, regular } = NodeExecution;
    useNodes({ node: { execution: rapid } });
    const timeouts = {
      node: "node",
      count: 5,
      durationMs: 3_050,
      result: "timeout" as const,
    };
    await insert([
      { ...timeouts, execution: regular },
      { ...timeouts, execution: rapid, ago: 8 },
      { ...timeouts, execution: rapid, project: "project-b" },
    ]);

    const { suggestions } = await getProjectSuggestions(null, "project-a");

    expect(suggestions).toEqual([]);
  });

  it("leaves failed calls out of the p95", async () => {
    const { rapid } = NodeExecution;
    useNodes({ node: { execution: rapid } });
    await insert([
      { node: "node", execution: rapid, count: 20, durationMs: 2_800 },
      {
        node: "node",
        execution: rapid,
        count: 500,
        durationMs: 10,
        result: "error",
      },
    ]);

    const { suggestions } = await getProjectSuggestions(null, "project-a");

    expect(suggestions).toEqual([
      expect.objectContaining({ reason: "near_limit", p95DurationMs: 2_800 }),
    ]);
  });
});
