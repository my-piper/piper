import { Pipeline } from "models/pipeline";
import { Check, CheckKind } from "models/test-case";
import { checkKindsOf, fitProblems } from "packages/tests/fit";
import { PipelineIOType } from "types/pipeline";
import { Primitive } from "types/primitive";
import { toInstance } from "utils/transform";
import { describe, expect, it } from "vitest";

const TYPES: PipelineIOType[] = [
  "boolean",
  "integer",
  "float",
  "string",
  "string[]",
  "json",
  "image",
  "image[]",
  "archive",
  "audio",
  "video",
];

// one optional input and one output of every type, named after it
const byType = Object.fromEntries(TYPES.map((type) => [type, { type }]));
const pipeline = toInstance({ inputs: byType, outputs: byType }, Pipeline);

const requiredPipeline = toInstance(
  {
    inputs: {
      prompt: { type: "string", required: true, default: "a cat" },
      enabled: { type: "boolean", required: true },
      seed: { type: "integer" },
    },
    outputs: {},
  },
  Pipeline
);

function inputsOf(values: object) {
  return new Map(Object.entries(values)) as Map<string, Primitive>;
}

function check(output: string, kind: string, expected?: unknown) {
  return new Check({
    output,
    kind: kind as CheckKind,
    expected: expected as Primitive,
  });
}

describe("the kinds of Check an output takes", () => {
  it.each<{ type: PipelineIOType; kinds: CheckKind[] }>([
    { type: "string", kinds: ["produced", "equals", "contains", "matches"] },
    { type: "boolean", kinds: ["produced", "equals"] },
    { type: "integer", kinds: ["produced", "equals"] },
    { type: "float", kinds: ["produced", "equals"] },
    { type: "json", kinds: ["produced", "equals"] },
    { type: "image", kinds: ["produced"] },
    { type: "image[]", kinds: ["produced"] },
    { type: "video", kinds: ["produced"] },
    { type: "audio", kinds: ["produced"] },
    { type: "archive", kinds: ["produced"] },
  ])("$type takes $kinds", ({ type, kinds }) => {
    const result = checkKindsOf(type);

    expect(result).toEqual(kinds);
  });
});

describe("the inputs of a Test Case", () => {
  it.each<{ type: PipelineIOType; value: unknown }>([
    { type: "boolean", value: true },
    { type: "boolean", value: false },
    { type: "integer", value: 0 },
    { type: "integer", value: -7 },
    { type: "float", value: 0 },
    { type: "float", value: 1.5 },
    { type: "string", value: "text" },
    { type: "string[]", value: "a|b" },
    { type: "json", value: '{"a":[1]}' },
    { type: "json", value: "null" },
    { type: "image", value: "https://example.com/a.png" },
    { type: "image[]", value: "https://example.com/a.png|b.png" },
    { type: "archive", value: "https://example.com/a.zip" },
    { type: "audio", value: "https://example.com/a.mp3" },
    { type: "video", value: "https://example.com/a.mp4" },
  ])("takes $value for a $type input", ({ type, value }) => {
    const problems = fitProblems(pipeline, inputsOf({ [type]: value }), []);

    expect(problems).toEqual([]);
  });

  it.each<{ type: PipelineIOType; value: unknown }>([
    { type: "boolean", value: "true" },
    { type: "boolean", value: 1 },
    { type: "integer", value: 1.5 },
    { type: "integer", value: "1" },
    { type: "float", value: "1.5" },
    { type: "float", value: Number.NaN },
    { type: "float", value: Number.POSITIVE_INFINITY },
    { type: "string", value: 5 },
    { type: "string", value: { a: 1 } },
    { type: "string[]", value: ["a", "b"] },
    { type: "json", value: { a: 1 } },
    { type: "image", value: true },
  ])("refuses $value for a $type input", ({ type, value }) => {
    const problems = fitProblems(pipeline, inputsOf({ [type]: value }), []);

    expect(problems).toEqual([`Input "${type}" must be ${type}`]);
  });

  it("refuses text that is not JSON for a json input", () => {
    const inputs = inputsOf({ json: "{a:1}" });

    const problems = fitProblems(pipeline, inputs, []);

    expect(problems).toEqual(['Input "json" must be valid JSON']);
  });

  it("refuses an input the pipeline does not have", () => {
    const inputs = inputsOf({ missing: "value" });

    const problems = fitProblems(pipeline, inputs, []);

    expect(problems).toEqual(['The pipeline has no input "missing"']);
  });

  it.each([
    { kind: "absent", values: { enabled: true } },
    { kind: "empty", values: { enabled: true, prompt: "" } },
    { kind: "null", values: { enabled: true, prompt: null } },
  ])(
    "needs a value for a required input with a default when it is $kind",
    ({ values }) => {
      const problems = fitProblems(requiredPipeline, inputsOf(values), []);

      expect(problems).toEqual(['Required input "prompt" has no value']);
    }
  );

  it("takes false for a required input and no value for an optional one", () => {
    const inputs = inputsOf({ prompt: "a dog", enabled: false, seed: "" });

    const problems = fitProblems(requiredPipeline, inputs, []);

    expect(problems).toEqual([]);
  });

  it("lists every problem", () => {
    const inputs = inputsOf({ seed: "one", missing: 1 });

    const problems = fitProblems(requiredPipeline, inputs, [
      check("nothing", "produced"),
    ]);

    expect(problems).toEqual([
      'Input "seed" must be integer',
      'The pipeline has no input "missing"',
      'Required input "prompt" has no value',
      'Required input "enabled" has no value',
      'The pipeline has no output "nothing"',
    ]);
  });
});

describe("the Checks of a Test Case", () => {
  it.each<{ output: PipelineIOType; kind: CheckKind; expected?: unknown }>([
    ...TYPES.map((output) => ({ output, kind: "produced" as const })),
    { output: "string", kind: "equals", expected: "text" },
    { output: "boolean", kind: "equals", expected: false },
    { output: "integer", kind: "equals", expected: 0 },
    { output: "float", kind: "equals", expected: 2.5 },
    { output: "json", kind: "equals", expected: "[1,2]" },
    { output: "string", kind: "contains", expected: "part" },
    { output: "string", kind: "matches", expected: "^a+$" },
    { output: "string", kind: "matches", expected: "a".repeat(500) },
  ])("takes $kind $expected on a $output output", (row) => {
    const checks = [check(row.output, row.kind, row.expected)];

    const problems = fitProblems(pipeline, new Map(), checks);

    expect(problems).toEqual([]);
  });

  it.each<{ output: PipelineIOType; kind: string }>([
    { output: "boolean", kind: "contains" },
    { output: "integer", kind: "matches" },
    { output: "float", kind: "contains" },
    { output: "json", kind: "matches" },
    { output: "image", kind: "equals" },
    { output: "image[]", kind: "equals" },
    { output: "video", kind: "contains" },
    { output: "audio", kind: "matches" },
    { output: "archive", kind: "equals" },
    { output: "string", kind: "unknown" },
  ])("refuses $kind on a $output output", ({ output, kind }) => {
    const checks = [check(output, kind, "value")];

    const problems = fitProblems(pipeline, new Map(), checks);

    expect(problems).toEqual([
      `Output "${output}" (${output}) can't be checked with "${kind}"`,
    ]);
  });

  it.each<{ output: PipelineIOType; expected: unknown }>([
    { output: "string", expected: undefined },
    { output: "string", expected: 1 },
    { output: "boolean", expected: "false" },
    { output: "integer", expected: 1.5 },
    { output: "float", expected: "1" },
    { output: "float", expected: null },
    { output: "json", expected: { a: 1 } },
  ])("refuses equals $expected on a $output output", ({ output, expected }) => {
    const checks = [check(output, "equals", expected)];

    const problems = fitProblems(pipeline, new Map(), checks);

    expect(problems).toEqual([
      `The expected value of output "${output}" must be ${output}`,
    ]);
  });

  it.each<{ kind: CheckKind; expected: unknown; problem: string }>([
    {
      kind: "contains",
      expected: undefined,
      problem: 'Output "string" needs a text to look for',
    },
    {
      kind: "equals",
      expected: "",
      problem: 'Output "string" needs an expected value',
    },
    {
      kind: "contains",
      expected: "",
      problem: 'Output "string" needs a text to look for',
    },
    {
      kind: "contains",
      expected: 5,
      problem: 'Output "string" needs a text to look for',
    },
    {
      kind: "matches",
      expected: undefined,
      problem: 'Output "string" needs a regular expression',
    },
    {
      kind: "matches",
      expected: "",
      problem: 'Output "string" needs a regular expression',
    },
    {
      kind: "matches",
      expected: true,
      problem: 'Output "string" needs a regular expression',
    },
    {
      kind: "matches",
      expected: "a".repeat(501),
      problem:
        'The regular expression of output "string" is longer than 500 characters',
    },
    {
      kind: "matches",
      expected: "(",
      problem: 'The regular expression of output "string" is invalid',
    },
  ])("refuses $kind $expected", ({ kind, expected, problem }) => {
    const checks = [check("string", kind, expected)];

    const problems = fitProblems(pipeline, new Map(), checks);

    expect(problems).toEqual([problem]);
  });

  it("refuses text that is not JSON as an expected json value", () => {
    const checks = [check("json", "equals", "{a:1}")];

    const problems = fitProblems(pipeline, new Map(), checks);

    expect(problems).toEqual([
      'The expected value of output "json" must be valid JSON',
    ]);
  });

  it("refuses an output the pipeline does not have", () => {
    const checks = [check("missing", "produced")];

    const problems = fitProblems(pipeline, new Map(), checks);

    expect(problems).toEqual(['The pipeline has no output "missing"']);
  });

  it("refuses a second Check of an output", () => {
    const checks = [
      check("string", "produced"),
      check("string", "contains", "a"),
    ];

    const problems = fitProblems(pipeline, new Map(), checks);

    expect(problems).toEqual(['Output "string" has more than one check']);
  });
});
