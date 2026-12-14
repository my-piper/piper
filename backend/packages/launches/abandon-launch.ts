import { subHours } from "date-fns";
import { ABANDONED_AFTER_HOURS, isAbandoned } from "./inactivity";
import { liveState } from "./live-state";
import { recordClaimedRun } from "./run-metrics";

/** The last error of a Launch the sweep found abandoned. */
export const ABANDONED_ERROR =
  "The launch was abandoned: it showed no activity for an hour";

/**
 * Ends a Launch the sweep found abandoned (#900), in the worker: checks
 * again that it shows no sign of activity, then claims its run as `error`
 * with its error in one step, and records the run, which plans its archive.
 * Answers false when it is gone, active, or ended meanwhile.
 */
export async function abandonLaunch(
  id: string,
  now: Date = new Date()
): Promise<boolean> {
  const launch = await liveState.get(id);
  if (!launch) {
    return false;
  }
  const quiet = subHours(now, ABANDONED_AFTER_HOURS).getTime();
  const started = (launch.startedAt ?? launch.launchedAt).getTime();
  if (!(await isAbandoned(id, quiet, started))) {
    return false;
  }
  const nodes = [...launch.pipeline.nodes.keys()];
  if (!(await liveState.abandoned(id, nodes, ABANDONED_ERROR))) {
    return false;
  }
  await recordClaimedRun(launch, "error", now);
  return true;
}
