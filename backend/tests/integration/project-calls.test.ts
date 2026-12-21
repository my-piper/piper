import mongo, { mongo as mongoClient } from "app/mongo";
import clickhouse from "app/clickhouse";
import { DataError, NotFoundError } from "types/errors";
import { LaunchRunStatus } from "models/launch-run";
import { User, UserRole } from "models/user";
import { getProjectCalls } from "packages/projects/calls";
import { getNodeRunsStats } from "packages/projects/stats";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createStatsTables, dropStatsTables } from "./clickhouse-tables";

const ALICE = new User({ _id: "user-alice" });
const BOB = new User({ _id: "user-bob" });
const ADMIN = new User({ _id: "user-admin", roles: [UserRole.admin] });

// P calls C (Alice's) and E (Bob's); C calls D (Bob's)
const PROJECTS = {
  "project-p": ALICE,
  "project-c": ALICE,
  "project-d": BOB,
  "project-e": BOB,
};

type Origin = { project: string; callers?: string[]; deploy?: string };

type Run = Origin & {
  status: LaunchRunStatus;
  durationMs: number;
  queuedMs?: number;
};

type Execution = Origin & { node: string; durationMs: number };

function origin({ project, callers = [], deploy = "" }: Origin) {
  const [parentNode = ""] = (callers.at(-1) ?? "").split(":").slice(1);
  return {
    project,
    deploy,
    parent: callers.length > 0 ? "parent-launch" : "",
    parentNode,
    callers,
    pipeline: `pipeline of ${project}`,
    launchedBy: "user-alice",
  };
}

async function insertRuns(runs: Run[]) {
  const launchedAt = Date.now() - 120_000;
  await clickhouse.insert({
    table: "launch_runs",
    format: "JSONEachRow",
    values: runs.map(({ status, durationMs, queuedMs = 0, ...run }, i) => ({
      ...origin(run),
      launchedAt: new Date(launchedAt).toISOString(),
      startedAt: new Date(launchedAt + queuedMs).toISOString(),
      finishedAt: new Date(launchedAt + queuedMs + durationMs).toISOString(),
      launch: `launch-${i}`,
      scope: "",
      status,
      queuedMs,
      durationMs,
    })),
    clickhouse_settings: { date_time_input_format: "best_effort" },
  });
}

async function insertExecutions(executions: Execution[]) {
  const startedAt = new Date(Date.now() - 60_000).toISOString();
  await clickhouse.insert({
    table: "node_executions",
    format: "JSONEachRow",
    values: executions.map(({ node, durationMs, ...execution }) => ({
      ...origin(execution),
      startedAt,
      finishedAt: startedAt,
      launch: "launch",
      node,
      execution: "regular",
      result: "done",
      waitMs: 0,
      durationMs,
      activeMs: durationMs,
      invocations: 1,
      attempts: 1,
    })),
    clickhouse_settings: { date_time_input_format: "best_effort" },
  });
}

describe("project calls", () => {
  beforeEach(async () => {
    await createStatsTables();
    await mongo.projects.deleteMany({ _id: { $in: Object.keys(PROJECTS) } });
    await mongo.projects.insertMany(
      Object.entries(PROJECTS).map(([_id, owner]) => ({
        _id,
        createdBy: { _id: owner._id },
      }))
    );

    await insertRuns([
      { project: "project-p", status: "done", durationMs: 9000 },
      {
        project: "project-c",
        callers: ["project-p:call_c"],
        deploy: "team/c",
        status: "done",
        durationMs: 1000,
        queuedMs: 100,
      },
      {
        project: "project-c",
        callers: ["project-p:call_c"],
        deploy: "team/c",
        status: "error",
        durationMs: 3000,
        queuedMs: 300,
      },
      // abandoned while queued: it never ran
      {
        project: "project-c",
        callers: ["project-p:call_c"],
        deploy: "team/c",
        status: "error",
        durationMs: 0,
        queuedMs: 1200,
      },
      // P itself ran as a child of another project
      {
        project: "project-c",
        callers: ["project-q:call_p", "project-p:call_c"],
        deploy: "team/c",
        status: "done",
        durationMs: 2000,
        queuedMs: 200,
      },
      // C called directly by another project: not P's call
      {
        project: "project-c",
        callers: ["project-q:call_c"],
        deploy: "team/c",
        status: "done",
        durationMs: 50_000,
      },
      {
        project: "project-e",
        callers: ["project-p:call_e"],
        deploy: "e",
        status: "interrupted",
        durationMs: 500,
      },
      {
        project: "project-d",
        callers: ["project-p:call_c", "project-c:call_d"],
        deploy: "d",
        status: "done",
        durationMs: 700,
      },
    ]);
    await insertExecutions([
      { project: "project-p", node: "work", durationMs: 100 },
      { project: "project-p", node: "call_c", durationMs: 9000 },
      {
        project: "project-c",
        callers: ["project-p:call_c"],
        node: "summarize",
        durationMs: 800,
      },
      {
        project: "project-c",
        callers: ["project-p:call_c"],
        node: "call_d",
        durationMs: 700,
      },
      {
        project: "project-c",
        callers: ["project-q:call_c"],
        node: "elsewhere",
        durationMs: 10,
      },
      {
        project: "project-d",
        callers: ["project-p:call_c", "project-c:call_d"],
        node: "deep",
        durationMs: 600,
      },
    ]);
  });

  afterAll(async () => {
    await dropStatsTables();
    await mongo.projects.deleteMany({ _id: { $in: Object.keys(PROJECTS) } });
    await Promise.all([clickhouse.close(), mongoClient.close()]);
  });

  it("lists the calls of the Project's own nodes, locking other owners' ones", async () => {
    const { calls, nodes } = await getProjectCalls(
      ALICE,
      "project-p",
      [],
      "30d"
    );

    expect(nodes).toEqual([]);
    expect(calls).toEqual([
      expect.objectContaining({
        hop: "project-p:call_c",
        node: "call_c",
        deploy: "team/c",
        pipeline: "pipeline of project-c",
        calls: 4,
        succeeded: 2,
        failed: 2,
        interrupted: 0,
        avgDurationMs: 2000,
        avgQueuedMs: 450,
        locked: false,
      }),
      expect.objectContaining({
        hop: "project-p:call_e",
        calls: 1,
        interrupted: 1,
        avgDurationMs: null,
        p95DurationMs: null,
        locked: true,
      }),
    ]);
  });

  it("leaves the calling nodes out of the Project's nodes", async () => {
    const nodes = await getNodeRunsStats("project-p", "30d");

    expect(nodes.map(({ node }) => node)).toEqual(["work"]);
  });

  it("expands a call into the called pipeline's nodes and its own calls", async () => {
    const { calls, nodes } = await getProjectCalls(
      ALICE,
      "project-p",
      ["project-p:call_c"],
      "30d"
    );

    expect(nodes.map(({ node }) => node)).toEqual(["summarize"]);
    expect(calls).toEqual([
      expect.objectContaining({
        hop: "project-c:call_d",
        node: "call_d",
        deploy: "d",
        calls: 1,
        locked: true,
      }),
    ]);
  });

  it("expands any depth for a viewer of every Project on the way", async () => {
    const { calls, nodes } = await getProjectCalls(
      ADMIN,
      "project-p",
      ["project-p:call_c", "project-c:call_d"],
      "30d"
    );

    expect(nodes.map(({ node }) => node)).toEqual(["deep"]);
    expect(calls).toEqual([]);
  });

  it("refuses to expand a call into a Project the viewer can't open", async () => {
    // settled together: awaiting one at a time leaves the other's rejection
    // unhandled when it comes first
    const [locked, deeper] = await Promise.allSettled([
      getProjectCalls(ALICE, "project-p", ["project-p:call_e"], "30d"),
      getProjectCalls(
        ALICE,
        "project-p",
        ["project-p:call_c", "project-c:call_d"],
        "30d"
      ),
    ]);

    expect(locked).toMatchObject({ status: "rejected" });
    expect((locked as PromiseRejectedResult).reason).toBeInstanceOf(
      NotFoundError
    );
    expect(deeper).toMatchObject({ status: "rejected" });
    expect((deeper as PromiseRejectedResult).reason).toBeInstanceOf(
      NotFoundError
    );
  });

  it("refuses a path through a Project the viewer can't open", async () => {
    const result = getProjectCalls(
      ALICE,
      "project-p",
      ["project-p:call_c", "project-d:deep"],
      "30d"
    );

    await expect(result).rejects.toBeInstanceOf(NotFoundError);
  });

  it("refuses a path that starts in another Project", async () => {
    const result = getProjectCalls(ALICE, "project-p", ["project-c:x"], "30d");

    await expect(result).rejects.toBeInstanceOf(DataError);
  });

  it("refuses a viewer who can't open the Project", async () => {
    const result = getProjectCalls(BOB, "project-p", [], "30d");

    await expect(result).rejects.toBeInstanceOf(NotFoundError);
  });
});
