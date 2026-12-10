import { LaunchFailure } from "models/launch";

/** What a Deploy consumer sees for a Child Launch that is gone. */
export const CHILD_EXPIRED = "A child launch expired";

// the wording `readChildren` used before causes were recorded (#835)
const CHILD_FAILED = /Child launch .+? \([^)\s]+\) failed: /g;
const CHILD_GONE =
  /Child launch .+? \([^)\s]+\) was not started or has expired/g;

/**
 * An error as a Deploy consumer sees it: with no Child Launch keys or ids.
 * A recorded cause wins; an error stored without one loses the Child Launch
 * wording it has.
 */
export function publicError({
  message,
  cause,
}: Pick<LaunchFailure, "message" | "cause">): string {
  return (
    cause ??
    message.replace(CHILD_FAILED, "").replace(CHILD_GONE, CHILD_EXPIRED)
  );
}

/**
 * A Launch's errors as Deploy consumers see them (#835): each reduced by
 * `publicError`, every one once, in the order they first appear. `failures`
 * give the recorded causes when they match the errors one to one; Launches
 * stored before #784 have none.
 */
export function publicErrors(
  errors: string[],
  failures?: LaunchFailure[]
): string[] {
  const reduced =
    failures?.length === errors.length
      ? failures.map(publicError)
      : errors.map((message) => publicError({ message }));
  return [...new Set(reduced)];
}
