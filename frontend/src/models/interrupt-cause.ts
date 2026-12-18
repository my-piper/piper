/**
 * Why a Launch was interrupted (backend models/interrupt-cause): a closed
 * set, answered only with the status `interrupted`. A Launch interrupted
 * before causes were kept has none.
 */
export type InterruptCause =
  | "user"
  | "agent"
  | "caller_ended"
  | "parent_failed"
  | "parent_interrupted"
  | "parent_finished"
  | "sibling_failed"
  | "start_failed"
  | "failed"
  | "outputs_awaited";
