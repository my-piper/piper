import { LaunchFailure } from "models/launch";
import { publicError } from "packages/launches/public-errors";

const UUID =
  /\b([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
// 16 hex characters or more, with a letter and a digit (an ObjectId, a hash)
const HEX_ID =
  /\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)([0-9a-f]{8})[0-9a-f]{8,}\b/gi;

const URL_PATTERN = /\bhttps?:\/\/[^\s"'`<>]+/gi;
// punctuation that ends a sentence rather than the URL
const TRAILING = /[.,;:!?)\]]+$/;

/** A URL as `host/…/<last path segment>`, with no scheme, query or hash. */
function shortUrl(href: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return href;
  }
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length === 0) {
    return url.host;
  }
  const last = segments[segments.length - 1];
  return segments.length > 1 ? `${url.host}/…/${last}` : `${url.host}/${last}`;
}

/** A text with each http(s) URL cut to its host and last path segment. */
export function shortenUrls(text: string): string {
  return text.replace(URL_PATTERN, (match) => {
    const trailing = match.match(TRAILING)?.[0] ?? "";
    return shortUrl(match.slice(0, match.length - trailing.length)) + trailing;
  });
}

/** A text with each UUID and long hex id cut to its first 8 characters. */
export function shortenIds(text: string): string {
  return text.replace(UUID, "$1…").replace(HEX_ID, "$1…");
}

/**
 * A failure as the Errors tab sums it up (#1021): its root cause, with no
 * Child Launch keys or ids at any depth, its URLs cut to their host and file
 * (#1029) and its long ids shortened.
 */
export function errorSummary(
  failure: Pick<LaunchFailure, "message" | "cause">
): string {
  return shortenIds(shortenUrls(publicError(failure)));
}
