import { mongo, redis } from "./runtime";
import { pipelineLaunch } from "./fixture";
import { data, run, state } from "packages/launches/launching";
import { archiveLaunch } from "packages/launches/archive-launch";
import { getLaunch } from "packages/launches/get-launch";
import {
  clearPipelineSnapshots,
  pipelineHash,
} from "packages/launches/pipeline-snapshots";
import { User, UserRole } from "models/user";
import { toPlain } from "utils/transform";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { liveState } from "packages/launches/live-state";
import {
  LAUNCH_ARCHIVED_GRACE,
  LAUNCH_HEARTBEAT,
  LAUNCH_RUN_RECORDED,
} from "packages/launches/live-state/keys";
import { describe, expect, it } from "vitest";

const admin = new User({ _id: "admin-user", roles: [UserRole.admin] });

const SNAPSHOTS_INDEX = join(
  __dirname,
  "../../../migrations/mongo/000034_add_pipeline_snapshots_used_index.up.json"
);

type Snapshot = {
  _id: string;
  pipeline: { description?: string };
  usedAt: Date;
};

// ADR 0025: a finished Launch's Nodes go to launchNodes; ADR 0027: its
// pipeline to a shared snapshot. User data keeps dotted keys and "$" strings
// (#815)
describe("archiving a Launch", () => {
  it("stores every Node and the pipeline, keeping user data as given", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    const line = { "a.b": { price: "$100" }, field: "$launchedAt" };
    await liveState.appendLogs(launch._id, "echo_node", [line]);

    const archived = await archiveLaunch(launch._id);
    const nodes = await mongo.launchNodes
      .find<{ _id: string; node: string }>({ launch: launch._id })
      .sort({ node: 1 })
      .toArray();
    const persisted = await mongo.launches.findOne({ _id: launch._id });

    expect(archived).toBe("archived");
    expect(nodes.map(({ node }) => node)).toEqual(["echo_node", "sink_node"]);
    expect(nodes[0]).toMatchObject({
      _id: `${launch._id}:echo_node`,
      logs: { lines: [line], dropped: 0 },
    });
    expect(persisted).toMatchObject({
      pipelineHash: pipelineHash(toPlain(launch.pipeline)),
      errors: [],
      failures: [],
    });
    expect(persisted).not.toHaveProperty("pipeline");
  });

  it("replaces the Nodes when archived again", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    await archiveLaunch(launch._id);

    await archiveLaunch(launch._id);

    expect(await mongo.launchNodes.countDocuments({ launch: launch._id })).toBe(
      2
    );
  });

  it("writes no Nodes for a Launch deleted before it was archived", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    await mongo.launches.deleteOne({ _id: launch._id });

    const archived = await archiveLaunch(launch._id);

    expect(archived).toBe("gone");
    expect(await mongo.launchNodes.countDocuments({ launch: launch._id })).toBe(
      0
    );
  });

  it("serves the state and data from the archive once the live state is gone", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    await archiveLaunch(launch._id);
    await redis.del(`launch:${launch._id}`);

    const served = {
      state: await state(launch._id),
      data: await data(launch._id),
    };

    expect(served.state).toMatchObject({ errors: [] });
    expect(served.data).toMatchObject({ errors: [] });
    expect(served.state.launchedAt).toEqual(launch.launchedAt);
  });

  it("leaves the live state in Redis only for the grace once archived", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);

    await archiveLaunch(launch._id);

    const ttl = await redis.ttl(`launch:${launch._id}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(LAUNCH_ARCHIVED_GRACE);
  });

  it("claims an abandoned Launch's run with its error once, on real Redis", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    // as if it never ended and its heartbeat lapsed
    await redis.del([
      LAUNCH_RUN_RECORDED(launch._id),
      LAUNCH_HEARTBEAT(launch._id),
    ]);

    const first = await liveState.abandoned(launch._id, [], "abandoned");
    const second = await liveState.abandoned(launch._id, [], "abandoned");

    expect([first, second]).toEqual([true, false]);
    expect(await liveState.errors(launch._id)).toEqual(["abandoned"]);
  });
});

describe("pipeline snapshots of archived Launches", () => {
  // a Launch whose pipeline no other test archives
  async function launched(description: string) {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    source.pipeline.description = description;
    return await run(source);
  }

  it('stores one snapshot for Launches with the same pipeline, its "$" strings as given', async () => {
    const description = `$launchedAt ${Math.random()}`;
    const first = await launched(description);
    const second = await launched(description);

    await archiveLaunch(first._id);
    await archiveLaunch(second._id);

    const hash = pipelineHash(toPlain(first.pipeline));
    const snapshots = await mongo.pipelineSnapshots
      .find<Snapshot>({ _id: hash })
      .toArray();
    const hashes = await mongo.launches
      .find<{ pipelineHash: string }>({ _id: { $in: [first._id, second._id] } })
      .map((stored) => stored.pipelineHash)
      .toArray();
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].pipeline.description).toBe(description);
    expect(hashes).toEqual([hash, hash]);
  });

  it("moves the snapshot's usedAt forward, never back", async () => {
    const launch = await launched(`used ${Math.random()}`);
    const hash = pipelineHash(toPlain(launch.pipeline));
    const later = new Date(Date.now() + 60_000);
    await archiveLaunch(launch._id);
    await mongo.pipelineSnapshots.updateOne(
      { _id: hash },
      { $set: { usedAt: later } }
    );

    await archiveLaunch(launch._id);

    const snapshot = await mongo.pipelineSnapshots.findOne<Snapshot>({
      _id: hash,
    });
    expect(snapshot.usedAt).toEqual(later);
  });

  it("serves the Launch's pipeline and state from the snapshot once the live state is gone", async () => {
    const launch = await launched(`served ${Math.random()}`);
    await archiveLaunch(launch._id);
    await redis.del(`launch:${launch._id}`);

    const served = await getLaunch(admin, launch._id);
    const servedState = await state(launch._id);

    expect(toPlain(served.pipeline)).toEqual(toPlain(launch.pipeline));
    expect(served).not.toHaveProperty("pipelineHash");
    expect(servedState).toMatchObject({ errors: [] });
  });

  it("serves the pipeline embedded in a Launch archived before snapshots", async () => {
    const launch = await launched(`embedded ${Math.random()}`);
    await archiveLaunch(launch._id);
    await redis.del(`launch:${launch._id}`);
    await mongo.launches.updateOne({ _id: launch._id }, [
      {
        $set: { pipeline: { $literal: toPlain(launch.pipeline) } },
      },
      { $unset: "pipelineHash" },
    ]);
    await mongo.pipelineSnapshots.deleteOne({
      _id: pipelineHash(toPlain(launch.pipeline)),
    });

    const served = await getLaunch(admin, launch._id);
    const servedState = await state(launch._id);

    expect(toPlain(served.pipeline)).toEqual(toPlain(launch.pipeline));
    expect(servedState).toMatchObject({ errors: [] });
  });

  it("clears the snapshots unused a day past the cutoff, through the usedAt index", async () => {
    const [command] = JSON.parse(readFileSync(SNAPSHOTS_INDEX, "utf8"));
    await mongo.pipelineSnapshots.createIndexes(command.indexes);
    const DAY = 24 * 60 * 60 * 1000;
    const cutoff = new Date(Date.now() - 7 * DAY);
    const tag = Math.random().toString(36).slice(2);
    const unused = (name: string, usedAt: Date) =>
      ({ _id: `${tag}-${name}`, pipeline: {}, usedAt }) as { _id: string };
    await mongo.pipelineSnapshots.insertMany([
      unused("stale", new Date(cutoff.getTime() - DAY - 1000)),
      unused("grace", new Date(cutoff.getTime() - DAY + 1000)),
      unused("recent", new Date()),
    ]);

    await clearPipelineSnapshots(cutoff);

    const left = await mongo.pipelineSnapshots
      .find({ _id: { $regex: `^${tag}-` } })
      .map(({ _id }) => _id)
      .toArray();
    const explained = await mongo.pipelineSnapshots
      .find({ usedAt: { $lt: cutoff } })
      .explain("queryPlanner");
    expect(left.sort()).toEqual([`${tag}-grace`, `${tag}-recent`]);
    expect(JSON.stringify(explained.queryPlanner.winningPlan)).toContain(
      '"indexName":"used_at"'
    );
  });
});
