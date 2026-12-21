import { LaunchFailure } from "models/launch";
import { publicError } from "packages/launches/public-errors";

const UUID =
  /\b([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
// 16 hex characters or more, with a letter and a digit (an ObjectId, a hash)
const HEX_ID =
  /\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)([0-9a-f]{8})[0-9a-f]{8,}\b/gi;

/** A text with each UUID and long hex id cut to its first 8 characters. */
export function shortenIds(text: string): string {
  return text.replace(UUID, "$1…").replace(HEX_ID, "$1…");
}

/**
 * A failure as the Errors tab sums it up (#1021): its root cause, with no
 * Child Launch keys or ids at any depth, and its long ids shortened.
 */
export function errorSummary(
  failure: Pick<LaunchFailure, "message" | "cause">
): string {
  return shortenIds(publicError(failure));
}
