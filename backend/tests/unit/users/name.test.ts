import { DataError } from "types/errors";
import { describe, expect, it } from "vitest";

const { toName, startingName } = await import("packages/users/name");

describe("display name", () => {
  it.each([
    { source: "Jane Doe", name: "Jane Doe" },
    { source: "  Jane Doe \n", name: "Jane Doe" },
    { source: "Jürgen Müller", name: "Jürgen Müller" },
    { source: "张伟", name: "张伟" },
    { source: "x".repeat(64), name: "x".repeat(64) },
  ])("accepts $source", ({ source, name }) => {
    expect(toName(source)).toBe(name);
  });

  it.each([
    { reason: "an empty name", source: "" },
    { reason: "a blank name", source: "   " },
    { reason: "a missing name", source: undefined },
    { reason: "a too long name", source: "x".repeat(65) },
    { reason: "a control character", source: "Jane\u0000Doe" },
    { reason: "a newline inside", source: "Jane\nDoe" },
  ])("rejects $reason", ({ source }) => {
    expect(() => toName(source as string)).toThrow(DataError);
  });
});

describe("starting name", () => {
  it.each([
    { email: "jane@example.com", given: "Jane Doe", name: "Jane Doe" },
    { email: "jane@example.com", given: "  Jane Doe ", name: "Jane Doe" },
    { email: "jane@example.com", given: undefined, name: "jane" },
    { email: "jane@example.com", given: "", name: "jane" },
    { email: "jane@example.com", given: "   ", name: "jane" },
    { email: "jane@example.com", given: "Jane\nDoe", name: "jane" },
    { email: "jane@example.com", given: "x".repeat(65), name: "jane" },
    { email: "a.b+c@example.com", given: undefined, name: "a.b+c" },
    {
      email: `${"é".repeat(70)}@example.com`,
      given: undefined,
      name: "é".repeat(64),
    },
    {
      email: `${"😀".repeat(70)}@example.com`,
      given: undefined,
      name: "😀".repeat(64),
    },
    { email: "\u0001@example.com", given: undefined, name: "User" },
  ])("gives $name for $email and $given", ({ email, given, name }) => {
    expect(startingName(email, given)).toBe(name);
  });
});
