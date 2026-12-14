import { liveState } from "./live-state";
import { recordLaunchRun } from "./run-metrics";

/** The last error of a Launch the sweep found abandoned. */
export const ABANDONED_ERROR =
  "The launch was abandoned: it showed no activity for an hour";

/**
 * Ends a Launch the sweep found abandoned (#900): its error, then its run
 * recorded as `error`, which plans its archive. Answers false when its live
 * state is gone or its run was recorded meanwhile.
 */
export async function abandonLaunch(id: string): Promise<boolean> {
  const launch = await liveState.get(id);
  if (!launch) {
    return false;
  }
  const { recorded, interrupted } = (await liveState.activity([id])).get(id);
  if (recorded || interrupted) {
    return false;
  }
  await liveState.abandoned(id, ABANDONED_ERROR);
  await recordLaunchRun(launch, "error");
  return true;
}
