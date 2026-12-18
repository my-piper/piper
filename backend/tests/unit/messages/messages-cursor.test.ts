import {
  cursorsOf,
  decodeMessagesCursor,
  encodeMessagesCursor,
} from "packages/messages/messages-cursor";
import { DataError } from "types/errors";
import { describe, expect, it } from "vitest";

// 2026-11-27 10:01:46 UTC
const SECOND = 1795773706;

describe("messages cursor", () => {
  it("reads back the second and count it was made of", () => {
    const cursor = encodeMessagesCursor({ second: SECOND, sent: 120 });

    const decoded = decodeMessagesCursor(cursor);

    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decoded).toEqual({ second: SECOND, sent: 120 });
  });

  it("is base64url of `<second>.<sent>`", () => {
    const cursor = encodeMessagesCursor({ second: SECOND, sent: 2 });

    expect(cursor).toBe("MTc5NTc3MzcwNi4y");
  });

  it.each([
    { cursor: "", why: "empty" },
    { cursor: "not a cursor", why: "not base64url" },
    { cursor: "MTc5NTc3MzcwNi4y=", why: "padded" },
    { cursor: "MTc5NTc3MzcwNi4w", why: "nothing sent (`.0`)" },
    { cursor: "MDEuMQ", why: "a leading zero (`01.1`)" },
    { cursor: Buffer.from("-1.1").toString("base64url"), why: "negative" },
    { cursor: Buffer.from("1.1.1").toString("base64url"), why: "three parts" },
    { cursor: Buffer.from("1e3.1").toString("base64url"), why: "an exponent" },
    {
      cursor: Buffer.from("12345678901.1").toString("base64url"),
      why: "an 11-digit second",
    },
    {
      cursor: Buffer.from("4294967296.1").toString("base64url"),
      why: "past the last DateTime second",
    },
    // decodes to `1795773706.2` too, but isn't the spelling encode gives
    { cursor: "MTc5NTc3MzcwNi4yA", why: "a trailing character" },
  ])("refuses a cursor that is $why", ({ cursor }) => {
    expect(() => decodeMessagesCursor(cursor)).toThrow(DataError);
  });

  it("counts the messages of one second on from the cursor's", () => {
    const after = { second: SECOND, sent: 3 };

    const cursors = cursorsOf([SECOND, SECOND, SECOND - 1, SECOND - 1], after);

    expect(cursors.map(decodeMessagesCursor)).toEqual([
      { second: SECOND, sent: 4 },
      { second: SECOND, sent: 5 },
      { second: SECOND - 1, sent: 1 },
      { second: SECOND - 1, sent: 2 },
    ]);
  });

  it("counts from one on a first page", () => {
    const cursors = cursorsOf([SECOND, SECOND - 1, SECOND - 1], null);

    expect(cursors.map(decodeMessagesCursor)).toEqual([
      { second: SECOND, sent: 1 },
      { second: SECOND - 1, sent: 1 },
      { second: SECOND - 1, sent: 2 },
    ]);
  });
});
