import { LAUNCH_STALLED_GRACE_S } from "consts/launches";

/** What tells whether a Launch that has not ended still runs. */
export type LiveSigns = {
  // until when it counts as active, in ms; null when nothing set it
  activeUntil: number | null;
  // it has a heartbeat: a Node of it runs or it waits for its turn
  heartbeat: boolean;
  // when it started (or was launched, before it started), in ms
  startedAt: number;
};

/**
 * Whether a Launch that has not ended is stalled at `now` (ms): no sign of
 * activity for LAUNCH_STALLED_GRACE_S past its active-until. A Launch with no
 * active-until (started before it was written, or not planned yet) is
 * stalled only without a heartbeat and when it started longer than the grace
 * ago.
 */
export function isStalled(
  { activeUntil, heartbeat, startedAt }: LiveSigns,
  now: number
): boolean {
  const grace = LAUNCH_STALLED_GRACE_S * 1000;
  if (activeUntil !== null) {
    return now > activeUntil + grace;
  }
  return !heartbeat && now > startedAt + grace;
}
