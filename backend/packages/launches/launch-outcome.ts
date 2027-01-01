import { InterruptCause } from "models/interrupt-cause";
import { Launch, LaunchFailure } from "models/launch";
import { LaunchRunStatus } from "models/launch-run";
import { liveState } from "./live-state";
import { publicErrors } from "./public-errors";

/** The signs of a Launch's end that its reader has; absent ones are unknown. */
export type EndSigns = {
  // the status its run was recorded with, in the live state
  recorded?: LaunchRunStatus | null;
  // the same status as stored on the Launch, which outlives the live state
  stored?: LaunchRunStatus | null;
  // it has errors
  failed?: boolean;
  // every pipeline output it waits for has a value
  outputsSet?: boolean;
  interrupted?: boolean;
};

/**
 * How a Launch ended, or null while it has not: the one rule every reader
 * follows. The recorded run wins (ADR 0035), so a Node that fails after its
 * Launch was recorded `done` doesn't change what anyone reads. The other
 * signs count only until the run is recorded: an error, then its outputs,
 * then an interrupt.
 */
export function endedAs({
  recorded,
  stored,
  failed,
  outputsSet,
  interrupted,
}: EndSigns): LaunchRunStatus | null {
  if (recorded ?? stored) {
    return recorded ?? stored;
  }
  if (failed) {
    return "error";
  }
  if (outputsSet) {
    return "done";
  }
  return interrupted ? "interrupted" : null;
}

/** How a live Launch ended, with what explains it. */
export type LiveEnd = {
  // null while it has not ended
  status: LaunchRunStatus | null;
  // every pipeline output it waits for has a value, however it ended
  outputsSet: boolean;
  interruptedAt: Date | null;
  interruptCause: InterruptCause | null;
  // its errors as stored, a fatal one first, and with their Nodes
  errors: string[];
  failures: LaunchFailure[];
  // the same errors as Deploy consumers see them
  publicErrors: string[];
};

/**
 * How a Launch ended by its live state, read in one step; null once the live
 * state expired. Read it before the outputs: a finished Launch then has every
 * output it will ever have. It does not check access.
 */
export async function liveEnd(launch: Launch): Promise<LiveEnd | null> {
  const signs = await liveState.endSigns(launch);
  if (!signs) {
    return null;
  }
  const { recorded, outputsSet, interruptedAt, errors, failures } = signs;
  const status = endedAs({
    recorded,
    failed: errors.length > 0,
    outputsSet,
    interrupted: !!interruptedAt,
  });
  return {
    status,
    outputsSet,
    interruptedAt,
    interruptCause: signs.interruptCause,
    errors,
    failures,
    publicErrors: publicErrors(errors, failures),
  };
}
