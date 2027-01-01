import { subHours } from "date-fns";
import { endLaunch } from "./end-launch";
import { ABANDONED_AFTER_HOURS, isAbandoned } from "./inactivity";
import { liveState } from "./live-state";
import { LAUNCH_ACTIVE_WINDOW } from "./live-state/keys";
import { launchEnded } from "./launch-ended";

/** The last error of a Launch the sweep found abandoned. */
export const ABANDONED_ERROR =
  "The launch was abandoned: it showed no activity for an hour";

/**
 * Ends a Launch the sweep found abandoned (#900), in the worker: checks
 * again that it shows no sign of activity, then claims its run as `error`
 * with its error in one step, and ends it, which frees its place in its Scope
 * and plans its archive.
 * One whose planned jobs all ended lost only its record: it ends as it would
 * have then, at its last sign of activity (ADR 0035).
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
  if (await liveState.nothingLeft(id)) {
    return endLaunch(launch, await lastActive(id, started));
  }
  const nodes = [...launch.pipeline.nodes.keys()];
  if (!(await liveState.abandoned(id, nodes, ABANDONED_ERROR))) {
    return false;
  }
  await launchEnded(launch, "error", now, { claimed: true });
  return true;
}

// when the Launch last showed a sign of activity, from its active-until
async function lastActive(id: string, started: number): Promise<Date> {
  const { activeUntil } = (await liveState.activity([id])).get(id);
  return new Date(Math.max(started, (activeUntil ?? 0) - LAUNCH_ACTIVE_WINDOW));
}
