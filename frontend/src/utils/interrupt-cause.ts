import { InterruptCause } from "src/models/interrupt-cause";
import { LaunchRun } from "src/models/launch-run";

/** What each cause reads as, wherever an interrupted Launch tells why. */
const TEXTS: Record<InterruptCause, string> = {
  user: "Stopped by a user",
  agent: "Stopped by an agent",
  caller_ended: "Dropped by its caller",
  parent_failed: "Its parent failed",
  parent_interrupted: "Its parent was stopped",
  parent_finished: "Its parent finished without it",
  sibling_failed: "A sibling launch failed",
  start_failed: "Could not start",
  failed: "Stopped after it failed",
  outputs_awaited: "Stopped once its awaited outputs were set",
};

/**
 * Why a Launch was interrupted, as a short phrase; null without a cause (a
 * Launch interrupted before causes were kept) or for one this app doesn't
 * know yet.
 */
export function interruptCauseText(
  cause: InterruptCause | string | null | undefined,
): string | null {
  return cause && Object.hasOwn(TEXTS, cause)
    ? TEXTS[cause as InterruptCause]
    : null;
}

/** The phrase for a recorded run: only an interrupted one tells why. */
export function runInterruptCause(
  run: Pick<LaunchRun, "status" | "interruptCause"> | null | undefined,
): string | null {
  return run?.status === "interrupted"
    ? interruptCauseText(run.interruptCause)
    : null;
}
