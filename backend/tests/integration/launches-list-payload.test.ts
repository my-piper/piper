import { mongo } from "./runtime";
import clickhouse from "app/clickhouse";
import { User, UserRole } from "models/user";
import { finishedSecondsOf } from "packages/launches/finished-metrics";
import { listLaunches } from "packages/launches/list-launches";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ulid } from "ulid";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const FINISHED_TABLE = join(
  __dirname,
  "../../../migrations/clickhouse/000004_pipeline_metrics_finished.up.sql"
);

const admin = new User({ _id: "admin-user", roles: [UserRole.admin] });

let project: string;

// a finished Launch as archive_launch leaves it: its pipeline, archived
// outputs, request and environment beside what a list shows
function finished(name: string, launchedAt: Date) {
  return {
    _id: `${project}-${name}`,
    launchedAt,
    startedAt: launchedAt,
    status: "error",
    cursor: ulid(launchedAt.getTime()),
    parent: null,
    launchedBy: { _id: "owner-user" },
    project: { _id: project, title: "Payload", createdBy: { _id: "owner" } },
    comment: "a comment",
    errors: ["boom"],
    failures: [
      { node: "resize", message: "boom" },
      { node: "gone", message: "lost" },
    ],
    inputs: {
      prompt: { type: "string", title: "Prompt", data: { value: "x" } },
    },
    outputs: {
      picture: { type: "image", title: "Picture", data: { url: "https://a" } },
    },
    pipeline: {
      nodes: {
        resize: { title: "Resize image", script: "x".repeat(10_000) },
      },
    },
    archived: { at: new Date(), outputs: { picture: "big" }, outputData: {} },
    launchRequest: { inputs: { prompt: "x" } },
    environment: { variables: { KEY: "ciphertext" } },
  };
}

describe("a page of the launches list reads only what it shows (#939)", () => {
  beforeEach(async () => {
    project = `payload-${randomUUID().slice(0, 8)}`;
  });

  it("leaves out the pipeline, the archive, the request and the environment", async () => {
    await mongo.launches.insertOne(
      finished("one", new Date()) as unknown as { _id: string }
    );

    const [launch] = await listLaunches(admin, { project, parent: "any" });

    expect(launch._id).toBe(`${project}-one`);
    expect(launch.pipeline).toBeUndefined();
    expect(launch.launchRequest).toBeUndefined();
    expect(launch.environment).toBeUndefined();
    expect(launch).not.toHaveProperty("archived");
    expect(launch.outputs.get("picture").title).toBe("Picture");
    expect(launch.inputs.get("prompt").title).toBe("Prompt");
    expect(launch.project.title).toBe("Payload");
  });

  it("gives each failure its Node's title from a pipeline archived on the Launch", async () => {
    await mongo.launches.insertOne(
      finished("one", new Date()) as unknown as { _id: string }
    );

    const [launch] = await listLaunches(admin, { project, parent: "any" });

    expect(
      launch.failures.map(({ node, message, nodeTitle }) => ({
        node,
        message,
        nodeTitle,
      }))
    ).toEqual([
      { node: "resize", message: "boom", nodeTitle: "Resize image" },
      { node: "gone", message: "lost", nodeTitle: undefined },
    ]);
  });

  it("keeps the Node title the archive stored with a failure (#941)", async () => {
    const { pipeline: _pipeline, ...plain } = finished("one", new Date());
    await mongo.launches.insertOne({
      ...plain,
      pipelineHash: "snapshot-hash",
      failures: [
        { node: "resize", message: "boom", nodeTitle: "Resize image" },
        { node: "gone", message: "lost" },
      ],
    } as unknown as { _id: string });

    const [launch] = await listLaunches(admin, { project, parent: "any" });

    expect(launch.failures.map(({ nodeTitle }) => nodeTitle)).toEqual([
      "Resize image",
      undefined,
    ]);
  });

  it("leaves a Launch without failures without them", async () => {
    const { failures: _failures, ...plain } = finished("one", new Date());
    await mongo.launches.insertOne(plain as unknown as { _id: string });

    const [launch] = await listLaunches(admin, { project, parent: "any" });

    expect(launch.failures).toBeUndefined();
  });

  it("pages by cursor without skipping or repeating a Launch", async () => {
    const now = Date.now();
    await mongo.launches.insertMany(
      Array.from(
        { length: 7 },
        (_, i) =>
          finished(`n${i}`, new Date(now - i * 1000)) as unknown as {
            _id: string;
          }
      )
    );

    const first = await listLaunches(admin, {
      project,
      parent: "any",
      limit: 3,
    });
    const second = await listLaunches(admin, {
      project,
      parent: "any",
      limit: 3,
      cursor: first.at(-1).cursor,
    });
    const third = await listLaunches(admin, {
      project,
      parent: "any",
      limit: 3,
      cursor: second.at(-1).cursor,
    });

    expect([...first, ...second, ...third].map(({ _id }) => _id)).toEqual(
      Array.from({ length: 7 }, (_, i) => `${project}-n${i}`)
    );
  });
});

describe("the durations of listed Launches from ClickHouse (#939)", () => {
  beforeAll(async () => {
    const [table] = readFileSync(FINISHED_TABLE, "utf8")
      .split(";")
      .map((statement) => statement.trim());
    await clickhouse.command({
      query: "DROP TABLE IF EXISTS pipeline_metrics_finished",
    });
    await clickhouse.command({ query: table });
  });

  afterAll(async () => {
    await clickhouse.command({
      query: "DROP TABLE IF EXISTS pipeline_metrics_finished",
    });
  });

  it("reads the durations of several Launches in one query", async () => {
    const launchedAt = new Date(Date.now() - 60_000);
    const finishedAt = Math.floor(Date.now() / 1000);
    await clickhouse.insert({
      table: "pipeline_metrics_finished",
      values: [
        { launch: "a", finishedAt, fromStart: 12 },
        { launch: "b", finishedAt, fromStart: 34 },
        { launch: "other", finishedAt, fromStart: 56 },
      ],
      format: "JSONEachRow",
    });

    const seconds = await finishedSecondsOf([
      { _id: "a", launchedAt },
      { _id: "b", launchedAt },
      { _id: "c", launchedAt },
    ]);

    expect(Object.fromEntries(seconds)).toEqual({ a: 12, b: 34 });
  });
});
