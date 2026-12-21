import { LaunchFailure } from "models/launch";
import { shortenUrls } from "packages/launches/error-summary";
import { ErrorKind } from "types/errors";

/**
 * What varies between two occurrences of one error, one capture group per
 * placeholder in PLACEHOLDERS: quoted strings (a backslash-escaped quote
 * stays inside), UUIDs, ObjectIds, hex values and numbers. Migration 000041
 * runs the same pattern in MongoDB ($regexFindAll, PCRE) to sign the
 * Launches stored before, so it uses only syntax both engines read alike
 * (no `.`, whose line ends differ), and a unit test keeps the two equal.
 * 000041 is frozen: URLs, which errorSignature cuts before this pattern runs
 * (#1046), are cut in Node only, and `launches resign-failures` re-signs
 * what is stored.
 */
export const SIGNATURE_PATTERN = [
  String.raw`("(?:[^"\\\n]|\\[^\n])*"|` +
    "`(?:[^`\\\\\\n]|\\\\[^\\n])*`" +
    String.raw`|(?<![a-z0-9])'(?:[^'\\\n]|\\[^\n])*'(?![a-z0-9]))`,
  String.raw`(\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b)`,
  String.raw`(\b[0-9a-f]{24}\b)`,
  String.raw`(\b0x[0-9a-f]+\b|\b(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{8,}\b)`,
  String.raw`(\b[0-9]+(?:\.[0-9]+)?)`,
].join("|");

/** The placeholder of each capture group of SIGNATURE_PATTERN, in order. */
export const PLACEHOLDERS = ["<str>", "<uuid>", "<id>", "<hex>", "<n>"];

/** The code points of a message read for its signature. */
export const SIGNATURE_INPUT_LIMIT = 2000;
/** The code points a signature keeps. */
export const SIGNATURE_LIMIT = 200;

const TRIMMED = /^[ \t\r\n]+|[ \t\r\n]+$/g;

// by code points, as MongoDB's $substrCP counts them
function head(text: string, limit: number): string {
  const points = Array.from(text);
  return points.length > limit ? points.slice(0, limit).join("") : text;
}

/**
 * The Error Signature of a message: what stays the same between occurrences
 * of one error. URLs are cut to their host and path, with no file name
 * (#1046), then values (quoted strings, ids, hex values, numbers) become
 * placeholders, and the text is trimmed and capped, so a Project's failures
 * group by node and signature (ADR 0028 addendum, GLOSSARY "Error Group").
 */
export function errorSignature(message: string): string {
  const pattern = new RegExp(SIGNATURE_PATTERN, "gi");
  const replaced = shortenUrls(
    head(message ?? "", SIGNATURE_INPUT_LIMIT)
  ).replace(
    pattern,
    (_match, ...groups: unknown[]) =>
      PLACEHOLDERS[
        groups
          .slice(0, PLACEHOLDERS.length)
          .findIndex((group) => group !== undefined)
      ]
  );
  return head(replaced.replace(TRIMMED, ""), SIGNATURE_LIMIT);
}

/**
 * The failure as a Launch stores it: with its Error Signature, from the
 * cause a Child Launch failed with when it has one (its message without
 * Child Launch keys or ids), and its kind, "app" unless the live state
 * recorded a user error.
 */
export function signedFailure(failure: LaunchFailure): LaunchFailure {
  const kind: ErrorKind = failure.kind === "user" ? "user" : "app";
  return new LaunchFailure({
    ...failure,
    signature: errorSignature(failure.cause ?? failure.message),
    kind,
  });
}
