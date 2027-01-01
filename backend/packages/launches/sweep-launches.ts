import { subDays, subHours } from "date-fns";
import { planArchive } from "./archive-launch";
import { launchHistory, LaunchTimes } from "./history";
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
    orphaned: await launchHistory.removeOrphanNodes(subHours(now, 1)),
  };
}

async function* chunks(
  launches: AsyncIterable<LaunchTimes>
): AsyncGenerator<LaunchTimes[]> {
  let chunk: LaunchTimes[] = [];
  for await (const launch of launches) {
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
  for await (const ended of chunks(launchHistory.unarchived(kept))) {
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
  for await (const unended of chunks(
    launchHistory.unended(kept, new Date(quiet))
  )) {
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
