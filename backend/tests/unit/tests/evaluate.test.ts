import { Check, CheckKind } from "models/test-case";
import { evaluateChecks, MAX_ACTUAL_LENGTH } from "packages/tests/evaluate";
import { describe, expect, it } from "vitest";

type Row = {
  type: string;
  value: unknown;
  expected?: string | number | boolean;
  passed: boolean;
};

function evaluate(
  kind: CheckKind,
  { type, value, expected }: Omit<Row, "passed">
) {
  const [result] = evaluateChecks(
    new Map([["out", type]]),
    [new Check({ output: "out", kind, expected })],
    new Map(value === undefined ? [] : [["out", value]])
  );
  return result;
}

describe("produced", () => {
  it.each<Row>([
    { type: "string", value: "text", passed: true },
    { type: "string", value: " ", passed: true },
    { type: "boolean", value: false, passed: true },
    { type: "integer", value: 0, passed: true },
    { type: "json", value: {}, passed: true },
    { type: "image", value: "https://files/a.png", passed: true },
    { type: "string", value: "", passed: false },
    { type: "string", value: null, passed: false },
    { type: "string", value: undefined, passed: false },
    { type: "json", value: null, passed: false },
    { type: "image", value: undefined, passed: false },
  ])("is $passed for the $type value $value", (row) => {
    const result = evaluate("produced", row);

    expect(result.passed).toBe(row.passed);
    expect(result).not.toHaveProperty("expected");
  });
});

describe("equals", () => {
  it.each<Row>([
    { type: "string", value: "a", expected: "a", passed: true },
    { type: "string", value: "a ", expected: "a", passed: false },
    { type: "string", value: "A", expected: "a", passed: false },
    { type: "boolean", value: false, expected: false, passed: true },
    { type: "boolean", value: true, expected: false, passed: false },
    { type: "boolean", value: false, expected: "false", passed: false },
    { type: "integer", value: 0, expected: 0, passed: true },
    { type: "integer", value: 0, expected: "0", passed: false },
    { type: "integer", value: 1, expected: 0, passed: false },
    { type: "float", value: 1.5, expected: 1.5, passed: true },
    { type: "integer", value: undefined, expected: 0, passed: false },
    {
      type: "json",
      value: { a: 1, b: [1, 2] },
      expected: '{ "b": [1, 2], "a": 1 }',
      passed: true,
    },
    { type: "json", value: [2, 1], expected: "[1,2]", passed: false },
    { type: "json", value: { a: "1" }, expected: '{"a":1}', passed: false },
    { type: "json", value: false, expected: "false", passed: true },
    { type: "json", value: 0, expected: "0", passed: true },
    { type: "json", value: { a: 1 }, expected: "{", passed: false },
  ])("is $passed for $type $value against $expected", (row) => {
    const result = evaluate("equals", row);

    expect(result.passed).toBe(row.passed);
    expect(result.expected).toBe(row.expected);
  });
});

describe("contains", () => {
  it.each<Row>([
    { type: "string", value: "a big dog", expected: "big", passed: true },
    { type: "string", value: "a big dog", expected: "Big", passed: false },
    { type: "string", value: "a.c", expected: ".", passed: true },
    { type: "string", value: "abc", expected: "a.c", passed: false },
    { type: "string", value: undefined, expected: "a", passed: false },
    { type: "integer", value: 123, expected: "2", passed: false },
  ])("is $passed for $value containing $expected", (row) => {
    const result = evaluate("contains", row);

    expect(result.passed).toBe(row.passed);
  });
});

describe("matches", () => {
  it.each<Row>([
    { type: "string", value: "order 42", expected: "\\d+", passed: true },
    { type: "string", value: "order", expected: "\\d+", passed: false },
    { type: "string", value: "order", expected: "^ord", passed: true },
    { type: "string", value: "order", expected: "(", passed: false },
    { type: "string", value: undefined, expected: ".*", passed: false },
    { type: "integer", value: 42, expected: "42", passed: false },
  ])("is $passed for $value matching $expected", (row) => {
    const result = evaluate("matches", row);

    expect(result.passed).toBe(row.passed);
  });

  it("fails a pattern that backtracks without end instead of hanging", () => {
    const value = `${"a".repeat(60)}!`;
    const startedAt = performance.now();

    const result = evaluate("matches", {
      type: "string",
      value,
      expected: "^(a+)+$",
    });

    expect(result.passed).toBe(false);
    expect(result.actual).toBe(value);
    // the limit is 500 ms; the margin is for a loaded machine
    expect(performance.now() - startedAt).toBeLessThan(3000);
  });
});

describe("the kept value", () => {
  it.each([
    { type: "string", value: "text", actual: "text" },
    { type: "boolean", value: false, actual: false },
    { type: "integer", value: 0, actual: 0 },
    { type: "float", value: 1.5, actual: 1.5 },
    { type: "json", value: { a: [1] }, actual: '{"a":[1]}' },
    { type: "json", value: "text", actual: '"text"' },
    { type: "json", value: false, actual: "false" },
  ])("is $actual for the $type value $value", ({ type, value, actual }) => {
    const result = evaluate("produced", { type, value });

    expect(result.actual).toBe(actual);
    expect(result).not.toHaveProperty("cut");
  });

  it.each([
    { type: "image", value: "https://files/a.png" },
    { type: "image[]", value: "https://files/a.png|https://files/b.png" },
    { type: "video", value: "https://files/a.mp4" },
    { type: "audio", value: "https://files/a.mp3" },
    { type: "archive", value: "https://files/a.zip" },
    { type: "string", value: "" },
    { type: "string", value: null },
    { type: "json", value: undefined },
  ])("is absent for the $type value $value", ({ type, value }) => {
    const result = evaluate("produced", { type, value });

    expect(result).not.toHaveProperty("actual");
    expect(result).not.toHaveProperty("cut");
  });

  it.each([
    {
      type: "string",
      value: "x".repeat(MAX_ACTUAL_LENGTH),
      actual: "x".repeat(10_000),
      cut: undefined,
    },
    {
      type: "string",
      value: "x".repeat(MAX_ACTUAL_LENGTH + 1),
      actual: "x".repeat(10_000),
      cut: true,
    },
    {
      type: "json",
      value: ["x".repeat(MAX_ACTUAL_LENGTH)],
      actual: `["${"x".repeat(9_998)}`,
      cut: true,
    },
  ])("is cut to 10 000 characters ($type, cut: $cut)", (row) => {
    const result = evaluate("produced", row);

    expect(result.actual).toBe(row.actual);
    expect(result.cut).toBe(row.cut);
    expect(result.passed).toBe(true);
  });

  it("judges the whole value, not the kept one", () => {
    const value = `${"x".repeat(MAX_ACTUAL_LENGTH)}end`;

    const result = evaluate("contains", {
      type: "string",
      value,
      expected: "end",
    });

    expect(result).toMatchObject({ passed: true, cut: true });
  });
});

describe("the Checks of a case", () => {
  it("gives one verdict per Check, in order, failing an unknown output", () => {
    const types = new Map([["text", "string"]]);
    const checks = [
      new Check({ output: "gone", kind: "produced" }),
      new Check({ output: "text", kind: "equals", expected: "hi" }),
    ];
    const outputs = new Map([
      ["gone", "value"],
      ["text", "hi"],
    ]);

    const results = evaluateChecks(types, checks, outputs);

    expect(results).toEqual([
      { output: "gone", kind: "produced", passed: false },
      {
        output: "text",
        kind: "equals",
        expected: "hi",
        passed: true,
        actual: "hi",
      },
    ]);
  });
});

describe("a json output that is empty text", () => {
  it.each([
    { expected: '""', passed: true },
    { expected: '"a"', passed: false },
  ])(
    "is $passed against $expected, with its value kept",
    ({ expected, passed }) => {
      const result = evaluate("equals", { type: "json", value: "", expected });

      expect(result).toMatchObject({ passed, actual: '""' });
    }
  );
});
