import { LaunchFailure } from "models/launch";
import { publicError } from "packages/launches/public-errors";

const UUID =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
// 16 hex characters or more, with a letter and a digit (an ObjectId, a hash)
const HEX_ID = /\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{16,}\b/gi;

const URL_PATTERN = /\bhttps?:\/\/[^\s"'`<>]+/gi;
// punctuation that ends a sentence rather than the URL
const TRAILING = /[.,;:!?)\]]+$/;

/**
 * A URL as `host/<path>/…`: with no scheme, credentials, query or hash, and
 * no file name (the last path segment) when it has one.
 */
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
  if (url.pathname.endsWith("/")) {
    return [url.host, ...segments].join("/");
  }
  return [url.host, ...segments.slice(0, -1), "…"].join("/");
}

/** A text with each http(s) URL cut to its host and path, with no file name. */
export function shortenUrls(text: string): string {
  return text.replace(URL_PATTERN, (match) => {
    const trailing = match.match(TRAILING)?.[0] ?? "";
    return shortUrl(match.slice(0, match.length - trailing.length)) + trailing;
  });
}

// where an id was, until the text around it is tidied (a private-use character)
const DROPPED = "\uE000";
// a dropped id with only brackets or quotes around it, and the space before
const WRAPPED = /[ \t]*(?:\(\uE000\)|\[\uE000\]|'\uE000'|"\uE000"|`\uE000`)/g;
const GAP = /[ \t]*\uE000+[ \t]*/g;
// what a sentence goes on with after a dropped id, with no space before it
const CLOSING = /^[,.;:!?)\]]/;

/**
 * A text with no UUIDs or long hex ids (#1047): the brackets or quotes left
 * empty go with them, and so does the space that would stand alone or
 * before punctuation.
 */
export function dropIds(text: string): string {
  let dropped = text.replace(UUID, DROPPED).replace(HEX_ID, DROPPED);
  // brackets and quotes nest: unwrap until none is left empty
  for (let unwrapped = ""; unwrapped !== dropped; ) {
    unwrapped = dropped;
    dropped = dropped.replace(WRAPPED, DROPPED);
  }
  return dropped.replace(GAP, (gap: string, offset: number, whole: string) => {
    const rest = whole.slice(offset + gap.length);
    return offset === 0 || rest === "" || CLOSING.test(rest) ? "" : " ";
  });
}

/**
 * A failure as the Errors tab sums it up (#1021): its root cause, with no
 * Child Launch keys or ids at any depth, its URLs cut to their host and path
 * (#1029, #1034) and no long ids (#1047), unless it has nothing else.
 */
export function errorSummary(
  failure: Pick<LaunchFailure, "message" | "cause">
): string {
  const text = shortenUrls(publicError(failure));
  // a cause that is only ids keeps them rather than showing nothing
  return dropIds(text) || text;
}
