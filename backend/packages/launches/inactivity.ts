import { liveState } from "./live-state";
import { LAUNCH_ACTIVE_WINDOW } from "./live-state/keys";

/** How long a Launch shows no sign of activity before it is abandoned. */
export const ABANDONED_AFTER_HOURS = 1;

/**
 * Whether a Launch shows no sign of activity since `quiet` (ms): no
 * heartbeat, no processing lock, its active-until and every delayed job's
 * due time before then. Answers false for one that ended or was interrupted.
 */
export async function isAbandoned(
  id: string,
  quiet: number,
  lastSign: number
): Promise<boolean> {
  const launch = await liveState.get(id);
  if (!launch) {
    return false;
  }
  const { recorded, interrupted, heartbeat, activeUntil } = (
    await liveState.activity([id])
  ).get(id);
  if (recorded || interrupted || heartbeat) {
    return false;
  }
  const { locked, lastDue } = await liveState.pendingWork(launch);
  const latest = Math.max(
    activeUntil ?? 0,
    lastDue === null ? 0 : lastDue + LAUNCH_ACTIVE_WINDOW,
    lastSign
  );
  return !locked && latest < quiet;
}
