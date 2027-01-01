import { mongo, mongoClient, redis } from "./runtime";
import { pipelineLaunch } from "./fixture";
import { run, state } from "packages/launches/launching";
import { archiveLaunch } from "packages/launches/archive-launch";
import { getLaunch } from "packages/launches/get-launch";
import { listLaunches } from "packages/launches/list-launches";
import { pipelineHash } from "packages/launches/history/pipeline-hash";
import { User, UserRole } from "models/user";
import { toPlain } from "utils/transform";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATION = join(
  __dirname,
  "../../../migrations/mongo/000036_backfill_pipeline_snapshots.up.json"
);

const admin = new User({ _id: "admin-user", roles: [UserRole.admin] });

type Stored = {
  _id: string;
  launchedAt: Date;
  pipelineHash?: string;
  pipeline?: object;
  failures?: { node: string; message: string; nodeTitle?: string }[];
};

async function apply() {
  const db = mongoClient.db(mongo.launches.dbName);
  const commands = JSON.parse(readFileSync(MIGRATION, "utf8"));
  for (const command of commands) {
    await db.command(command);
  }
}

// a finished Launch whose live state is gone, archived as a snapshot
async function archived() {
  const source = pipelineLaunch();
  source.launchRequest.inclusive = { nodes: [] };
  source.pipeline.description = `backfill ${Math.random()}`;
  const launch = await run(source);
  await archiveLaunch(launch._id);
  await redis.del(`launch:${launch._id}`);
  return launch;
}

// a Launch as archive_launch left it between #902 and #941: its pipeline on
// the document, failures without their Node's title
async function archivedBeforeSnapshots() {
  const launch = await archived();
  await mongo.launches.updateOne({ _id: launch._id }, [
    {
      $set: {
        pipeline: { $literal: toPlain(launch.pipeline) },
        failures: {
          $literal: [
            { node: "sink_node", message: "boom" },
            { node: "gone", message: "lost" },
          ],
        },
      },
    },
    { $unset: "pipelineHash" },
  ]);
  await mongo.pipelineSnapshots.deleteOne({
    _id: pipelineHash(toPlain(launch.pipeline)),
  });
  return launch;
}

async function stored(id: string): Promise<Stored> {
  return await mongo.launches.findOne<Stored>({ _id: id });
}

// ADR 0027 (#946): migration 000036 moves the pipelines embedded before
// snapshots into snapshots of their own, so no reader needs a fallback
describe("backfilling the pipeline snapshots", () => {
  it("moves an embedded pipeline into a snapshot the Launch refers to", async () => {
    const launch = await archivedBeforeSnapshots();
    const { launchedAt } = await stored(launch._id);

    await apply();

    const backfilled = await stored(launch._id);
    const snapshot = await mongo.pipelineSnapshots.findOne<{
      pipeline: object;
      usedAt: Date;
    }>({ _id: `launch:${launch._id}` });
    expect(backfilled.pipelineHash).toBe(`launch:${launch._id}`);
    expect(backfilled).not.toHaveProperty("pipeline");
    expect(snapshot.pipeline).toEqual(toPlain(launch.pipeline));
    expect(snapshot.usedAt).toEqual(launchedAt);
  });

  it("stores each failure with its Node's title, when the pipeline has it", async () => {
    const launch = await archivedBeforeSnapshots();

    await apply();

    expect((await stored(launch._id)).failures).toEqual([
      {
        node: "sink_node",
        message: "boom",
        nodeTitle: "Sink",
      },
      { node: "gone", message: "lost" },
    ]);
  });

  it("serves the Launch as it was served from its embedded pipeline", async () => {
    const launch = await archivedBeforeSnapshots();

    await apply();

    const served = await getLaunch(admin, launch._id);
    const servedState = await state(launch._id);
    const listed = await listLaunches(admin, {
      project: launch.project._id,
      parent: "any",
    });
    expect(toPlain(served.pipeline)).toEqual(toPlain(launch.pipeline));
    expect(served).not.toHaveProperty("pipelineHash");
    expect(servedState).toMatchObject({ errors: [] });
    expect(
      listed
        .find(({ _id }) => _id === launch._id)
        .failures.map(({ nodeTitle }) => nodeTitle)
    ).toEqual(["Sink", undefined]);
  });

  it("leaves Launches without an embedded pipeline as they are", async () => {
    const snapshotted = await archived();
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const unarchived = await run(source);
    const before = [
      await stored(snapshotted._id),
      await stored(unarchived._id),
    ];

    await apply();

    expect([
      await stored(snapshotted._id),
      await stored(unarchived._id),
    ]).toEqual(before);
  });

  // archived again by code without the fallback before the migration ran
  it("drops the pipeline a Launch kept beside its snapshot", async () => {
    const launch = await archived();
    const { pipelineHash: hash } = await stored(launch._id);
    await mongo.launches.updateOne({ _id: launch._id }, [
      { $set: { pipeline: { $literal: toPlain(launch.pipeline) } } },
    ]);

    await apply();

    const backfilled = await stored(launch._id);
    expect(backfilled.pipelineHash).toBe(hash);
    expect(backfilled).not.toHaveProperty("pipeline");
  });

  it("changes nothing when applied again", async () => {
    const launch = await archivedBeforeSnapshots();
    await apply();
    const first = await stored(launch._id);
    const snapshot = await mongo.pipelineSnapshots.findOne({
      _id: `launch:${launch._id}`,
    });

    await apply();

    expect(await stored(launch._id)).toEqual(first);
    expect(
      await mongo.pipelineSnapshots.findOne({ _id: `launch:${launch._id}` })
    ).toEqual(snapshot);
  });
});
