import { mongo, redis } from "./runtime";
import { pipelineLaunch } from "./fixture";
import { data, run, state } from "packages/launches/launching";
import { archiveLaunch } from "packages/launches/archive-launch";
import { liveState } from "packages/launches/live-state";
import {
  LAUNCH_ARCHIVED_GRACE,
  LAUNCH_HEARTBEAT,
  LAUNCH_RUN_RECORDED,
} from "packages/launches/live-state/keys";
import { describe, expect, it } from "vitest";

// ADR 0025: a finished Launch's Nodes go to launchNodes, its pipeline onto
// its document; user data keeps dotted keys and "$" strings (#815)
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
      pipeline: { name: launch.pipeline.name },
      errors: [],
      failures: [],
    });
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
