import mongo from "app/mongo";
import { subDays, subHours } from "date-fns";
import { ENDED_STATUSES } from "models/launch-run";
import { planArchive } from "./archive-launch";
import { liveState } from "./live-state";

// how many Launches one run of the sweep looks at, per kind
const BATCH = 500;
// a Launch with no sign of activity for this long is abandoned
export const ABANDONED_AFTER_HOURS = 1;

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
 * retention still keeps:
 * - an ended Launch without an archive whose live state is still there (its
 *   archive was never planned, or failed for good): archived again;
 * - a Launch that never ended and showed no sign of activity for
 *   ABANDONED_AFTER_HOURS: ended as `error` and then archived, in the worker;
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

async function rearchive(kept: Date, now: Date): Promise<number> {
  const ended = await mongo.launches
    .find<{ _id: string }>(
      {
        status: { $in: ENDED_STATUSES },
        launchedAt: { $gte: kept },
        archived: { $exists: false },
      },
      { projection: { _id: 1 } }
    )
    .limit(BATCH)
    .toArray();
  const activity = await liveState.activity(ended.map(({ _id }) => _id));
  const live = ended.filter(({ _id }) => activity.get(_id).live);
  for (const { _id } of live) {
    planArchive(_id, { jobId: jobId("sweep-archive", _id, now) });
  }
  return live.length;
}

async function abandon(kept: Date, now: Date): Promise<number> {
  const quiet = subHours(now, ABANDONED_AFTER_HOURS).getTime();
  // only an ended Launch stores a status (recordLaunchRun)
  const unended = await mongo.launches
    .find<{ _id: string; launchedAt: Date; startedAt?: Date }>(
      { status: null, launchedAt: { $gte: kept, $lt: new Date(quiet) } },
      { projection: { _id: 1, launchedAt: 1, startedAt: 1 } }
    )
    .limit(BATCH)
    .toArray();
  const activity = await liveState.activity(unended.map(({ _id }) => _id));
  const abandoned = unended.filter(({ _id, launchedAt, startedAt }) => {
    const { recorded, interrupted, heartbeat, live, activeUntil } =
      activity.get(_id);
    const lastSign = activeUntil ?? new Date(startedAt ?? launchedAt).getTime();
    return live && !recorded && !interrupted && !heartbeat && lastSign < quiet;
  });
  for (const { _id } of abandoned) {
    planArchive(_id, { abandoned: true, jobId: jobId("abandon", _id, now) });
  }
  return abandoned.length;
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
