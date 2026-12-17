import { stableStringify } from "utils/stable-stringify";
import { describe, expect, it } from "vitest";

describe("stable JSON text", () => {
  it("sorts the keys of nested objects", () => {
    const value = { b: 1, a: { d: [3, 1], c: "x" } };

    const text = stableStringify(value);

    expect(text).toBe('{"a":{"c":"x","d":[3,1]},"b":1}');
  });

  it("gives the same text whatever order the keys were set in", () => {
    const first = { a: 1, b: { c: 2, d: 3 } };
    const second = { b: { d: 3, c: 2 }, a: 1 };

    const texts = [stableStringify(first), stableStringify(second)];

    expect(texts[0]).toBe(texts[1]);
  });

  it.each([
    { value: { a: undefined, b: 1 }, text: '{"b":1}' },
    { value: { a: () => 1, b: Symbol("s") }, text: "{}" },
    { value: [undefined, () => 1, Symbol("s")], text: "[null,null,null]" },
    { value: [NaN, Infinity], text: "[null,null]" },
    {
      value: { at: new Date("2026-01-02T03:04:05.000Z") },
      text: '{"at":"2026-01-02T03:04:05.000Z"}',
    },
    { value: { "a.b": "$x", 'k"q': null }, text: '{"a.b":"$x","k\\"q":null}' },
    { value: "text", text: '"text"' },
    { value: null, text: "null" },
  ])("writes $text as JSON.stringify does, keys sorted", ({ value, text }) => {
    const written = stableStringify(value);

    expect(written).toBe(text);
    expect(JSON.parse(written as string)).toEqual(
      JSON.parse(JSON.stringify(value))
    );
  });

  it("answers undefined where JSON.stringify does", () => {
    const written = stableStringify(undefined);

    expect(written).toBeUndefined();
  });
});
