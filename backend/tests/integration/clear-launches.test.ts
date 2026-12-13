import { mongo } from "./runtime";
import { clearLaunches } from "packages/launches/clear-launches";
import { liveState } from "packages/launches/live-state";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ENDED_STATUSES } from "models/launch-run";
import { beforeEach, describe, expect, it } from "vitest";
import { launchFixture } from "../fixtures/launch";

const STATUS_INDEX = join(
  __dirname,
  "../../../migrations/mongo/000023_add_launches_status_index.up.json"
);
const DAY = 24 * 60 * 60 * 1000;
const CUTOFF = new Date(Date.now() - 7 * DAY);
const OLD = new Date(Date.now() - 10 * DAY);
const RECENT = new Date(Date.now() - DAY);

let run: string;

// a stored Launch with one artefact
async function stored(
  name: string,
  launchedAt: Date,
  status?: string
): Promise<string> {
  const _id = `${run}-${name}`;
  await mongo.launches.insertOne({
    _id,
    launchedAt,
    ...(status && { status }),
  } as { _id: string });
  await mongo.launchArtefacts.insertOne({
    _id: `${_id}-artefact`,
    launch: _id,
    filledAt: launchedAt,
  } as { _id: string });
  return _id;
}

async function remaining(ids: string[]) {
  const launches = await mongo.launches
    .find({ _id: { $in: ids } })
    .map(({ _id }) => _id)
    .toArray();
  const artefacts = await mongo.launchArtefacts
    .find<{ launch: string }>({ launch: { $in: ids } })
    .map(({ launch }) => launch)
    .toArray();
  return { launches: launches.sort(), artefacts: artefacts.sort() };
}

beforeEach(async () => {
  run = `clear-${randomUUID()}`;
  await mongo.launches.deleteMany({ launchedAt: { $lt: CUTOFF } });
});

describe("clearing old Launches", () => {
  it("deletes ended Launches older than the cutoff with their artefacts", async () => {
    const done = await stored("done", OLD, "done");
    const error = await stored("error", OLD, "error");
    const interrupted = await stored("interrupted", OLD, "interrupted");
    const recent = await stored("recent", RECENT, "done");

    const deleted = await clearLaunches(CUTOFF);

    expect(deleted).toBe(3);
    expect(await remaining([done, error, interrupted, recent])).toEqual({
      launches: [recent],
      artefacts: [recent],
    });
  });

  it("keeps an old Launch that is still live", async () => {
    const running = await stored("running", OLD);
    await liveState.create(
      Object.assign(launchFixture(), { _id: running }),
      []
    );

    const deleted = await clearLaunches(CUTOFF);

    expect(deleted).toBe(0);
    expect(await remaining([running])).toEqual({
      launches: [running],
      artefacts: [running],
    });
  });

  it("deletes an old Launch that never ended and has no live state", async () => {
    const abandoned = await stored("abandoned", OLD);
    const recent = await stored("recent", RECENT);

    const deleted = await clearLaunches(CUTOFF);

    expect(deleted).toBe(1);
    expect(await remaining([abandoned, recent])).toEqual({
      launches: [recent],
      artefacts: [recent],
    });
  });
});

// the stages of a query plan, depth first
function stages(plan: Record<string, unknown>): Record<string, unknown>[] {
  const inputs = [
    plan["inputStage"],
    ...((plan["inputStages"] as unknown[]) ?? []),
  ].filter(Boolean) as Record<string, unknown>[];
  return [plan, ...inputs.flatMap(stages)];
}

describe("the cleanup queries", () => {
  it.each([
    ["ended", { status: { $in: ENDED_STATUSES } }],
    ["never ended", { status: null }],
  ])("find %s Launches through status_launched", async (_, filter) => {
    const [command] = JSON.parse(readFileSync(STATUS_INDEX, "utf8"));
    await mongo.launches.createIndexes(command.indexes);

    const explained = await mongo.launches
      .find({ ...filter, launchedAt: { $lt: CUTOFF } })
      .explain("queryPlanner");

    const winning = stages(
      explained.queryPlanner.winningPlan as Record<string, unknown>
    );
    expect(winning.map(({ stage }) => stage)).not.toContain("COLLSCAN");
    expect(winning.map(({ indexName }) => indexName)).toContain(
      "status_launched"
    );
  });
});
