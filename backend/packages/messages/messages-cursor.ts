import { DataError } from "types/errors";

/**
 * Where a page of Pipeline Messages ended: the second of its last message
 * (`createdAt` as Unix seconds) and how many messages of that second the
 * pages so far sent, in the list's order (ADR 0028). `pipeline_messages` has
 * no ID, and many messages share a second, so the second alone can't say
 * where the next page starts.
 */
export type MessagesCursor = { second: number; sent: number };

// `<second>.<sent>`, both without leading zeros; base64url makes it opaque
const DECODED = /^(0|[1-9]\d{0,9})\.([1-9]\d{0,8})$/;
const ENCODED = /^[A-Za-z0-9_-]{1,32}$/;
// the last second a ClickHouse DateTime (UInt32) holds
const MAX_SECOND = 0xffffffff;

export function encodeMessagesCursor({ second, sent }: MessagesCursor): string {
  return Buffer.from(`${second}.${sent}`).toString("base64url");
}

/** The cursor a page of messages answered; a malformed one is a DataError (400). */
export function decodeMessagesCursor(cursor: string): MessagesCursor {
  const decoded = ENCODED.test(cursor)
    ? Buffer.from(cursor, "base64url").toString()
    : "";
  const match = DECODED.exec(decoded);
  // the one spelling encodeMessagesCursor gives, not one of its look-alikes
  if (
    !match ||
    encodeMessagesCursor(parse(match)) !== cursor ||
    parse(match).second > MAX_SECOND
  ) {
    throw new DataError("The cursor is not one of a messages page");
  }
  return parse(match);
}

function parse([, second, sent]: RegExpExecArray): MessagesCursor {
  return { second: Number(second), sent: Number(sent) };
}

/**
 * The cursor of each message of a page, in the order the page lists them:
 * the messages of one second count on from those the page's own cursor says
 * were sent before it.
 */
export function cursorsOf(
  seconds: number[],
  after: MessagesCursor | null
): string[] {
  let { second, sent } = after ?? { second: -1, sent: 0 };
  return seconds.map((current) => {
    sent = current === second ? sent + 1 : 1;
    second = current;
    return encodeMessagesCursor({ second, sent });
  });
}
