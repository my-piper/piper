/**
 * Why a Launch was interrupted, as the caller of `launching.interrupt` tells
 * it. A closed set; the first one recorded for a Launch wins.
 */
export const INTERRUPT_CAUSES = [
  // a user stopped it (POST /api/launches/:id/interrupt)
  "user",
  // an agent stopped it (the MCP tool interrupt_launch)
  "agent",
  // the Node that started this Child Launch ended and left it running
  "caller_ended",
  // its parent Launch failed
  "parent_failed",
  // its parent Launch was interrupted
  "parent_interrupted",
  // its parent Launch finished on its awaited outputs while it still ran
  "parent_finished",
  // another Child Launch of the same Node failed or expired
  "sibling_failed",
  // this Child Launch could not start
  "start_failed",
  // the Launch itself failed and stopped its other branches; it stays `error`
  "failed",
  // the outputs its caller awaits are set; it stays `done`
  "outputs_awaited",
] as const;

export type InterruptCause = (typeof INTERRUPT_CAUSES)[number];

/**
 * The cause the Child Launches of a Launch get when it is interrupted with
 * this one (null: the parent was interrupted before causes were kept).
 */
export function childInterruptCause(
  parent: InterruptCause | null
): InterruptCause {
  switch (parent) {
    case "failed":
      return "parent_failed";
    case "outputs_awaited":
      return "parent_finished";
    default:
      return "parent_interrupted";
  }
}

/** The value as a cause, or null for anything else (a Launch that has none). */
export function toInterruptCause(value: unknown): InterruptCause | null {
  return INTERRUPT_CAUSES.includes(value as InterruptCause)
    ? (value as InterruptCause)
    : null;
}
