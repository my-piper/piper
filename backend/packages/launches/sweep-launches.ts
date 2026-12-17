import mongo from "app/mongo";
import { subDays, subHours } from "date-fns";
import { ENDED_STATUSES } from "models/launch-run";
import { planArchive } from "./archive-launch";
import { ABANDONED_AFTER_HOURS, isAbandoned } from "./inactivity";
import { liveState } from "./live-state";

// how many Launches the sweep checks against live state at once
const CHUNK = 200;

// Planned with a job id per Launch and hour: sweeps of the same hour plan it
// once, and a job that failed for good (kept by the queue) does not stop the
// next hour's sweep from planning it again.
function jobId(kind: string, launch: string, now: Date): string {
  return `${kind}-${launch}-${Math.floor(now.getTime() / 3_600_000)}`;
}

export type SweepResult = {
  // ended Launches whose archive was planned again
  unarchived: number;
  // Launches found abandoned, planned to be ended
  abandoned: number;
  // Launches deleted while they were archived, whose Nodes went
  orphaned: number;
};

/**
 * Finds what archiving missed (ADR 0025, #900), among the Launches the
 * retention still keeps; each run goes through all of them:
 * - an ended Launch with no complete archive whose live state is still
 *   there (its archive was never planned, failed for good, or stopped at a
 *   snapshot): archived again;
 * - a Launch that never ended and showed no sign of activity for
 *   ABANDONED_AFTER_HOURS: ended as `error` and then archived, in the worker,
 *   which checks again;
 * - archived Nodes of the last hour whose Launch is gone (deleted while it
 *   was archived): deleted.
 */
export async function sweepLaunches(
  keepDays: number,
  now: Date = new Date()
): Promise<SweepResult> {
  const kept = subDays(now, keepDays);
  return {
    unarchived: await rearchive(kept, now),
    abandoned: await abandon(kept, now),
    orphaned: await dropOrphans(now),
  };
}

type Found = { _id: string; launchedAt: Date; startedAt?: Date };

// the Launches matching `filter`, newest first, in chunks
async function* chunks(filter: object): AsyncGenerator<Found[]> {
  const cursor = mongo.launches
    .find<Found>(filter, {
      projection: { _id: 1, launchedAt: 1, startedAt: 1 },
    })
    .sort({ launchedAt: -1 });
  let chunk: Found[] = [];
  for await (const launch of cursor) {
    chunk.push(launch);
    if (chunk.length === CHUNK) {
      yield chunk;
      chunk = [];
    }
  }
  if (chunk.length > 0) {
    yield chunk;
  }
}

async function rearchive(kept: Date, now: Date): Promise<number> {
  let planned = 0;
  for await (const ended of chunks({
    status: { $in: ENDED_STATUSES },
    launchedAt: { $gte: kept },
    // `null`, not `$exists: false`: only this form uses the partial index
    // unarchived_status_launched (#938), which holds the unarchived Launches
    // alone; status_launched would read every ended Launch of the retention
    archived: null,
  })) {
    const activity = await liveState.activity(ended.map(({ _id }) => _id));
    for (const { _id } of ended) {
      if (activity.get(_id).live) {
        planArchive(_id, { jobId: jobId("sweep-archive", _id, now) });
        planned++;
      }
    }
  }
  return planned;
}

async function abandon(kept: Date, now: Date): Promise<number> {
  const quiet = subHours(now, ABANDONED_AFTER_HOURS).getTime();
  let planned = 0;
  // only an ended Launch stores a status (recordLaunchRun)
  for await (const unended of chunks({
    status: null,
    launchedAt: { $gte: kept, $lt: new Date(quiet) },
  })) {
    for (const { _id, launchedAt, startedAt } of unended) {
      const started = new Date(startedAt ?? launchedAt).getTime();
      if (await isAbandoned(_id, quiet, started)) {
        planArchive(_id, {
          abandoned: true,
          jobId: jobId("abandon", _id, now),
        });
        planned++;
      }
    }
  }
  return planned;
}

async function dropOrphans(now: Date): Promise<number> {
  const recent = (await mongo.launchNodes.distinct("launch", {
    archivedAt: { $gte: subHours(now, 1) },
  })) as string[];
  if (recent.length === 0) {
    return 0;
  }
  const existing = new Set(
    (await mongo.launches.distinct("_id", {
      _id: { $in: recent },
    })) as string[]
  );
  const orphans = recent.filter((id) => !existing.has(id));
  if (orphans.length > 0) {
    await mongo.launchNodes.deleteMany({ launch: { $in: orphans } });
  }
  return orphans.length;
}
