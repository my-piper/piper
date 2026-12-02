// The run each error a Node's job threw came from, for the queue's failure
// hook. BullMQ emits `failed` in the worker that ran the job, with the very
// error the processor threw (for an active job), so the token is kept by
// that object, without changing it. A job the queue finds stalled fails with
// an Error of the queue's own, which carries no run.
const runs = new WeakMap<object, string>();

/** The run `owner` threw `error`, which fails its job. */
export function thrownBy(error: unknown, owner: string): void {
  if (typeof error === "object" && error !== null) {
    runs.set(error, owner);
  }
}

/** The token of the run that threw `error`, or null when none is known. */
export function runThatThrew(error: unknown): string | null {
  return typeof error === "object" && error !== null
    ? (runs.get(error) ?? null)
    : null;
}
