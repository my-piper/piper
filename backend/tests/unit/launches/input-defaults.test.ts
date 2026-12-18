import { toInstance } from "utils/transform";
import { Pipeline } from "models/pipeline";
import {
  joinNodeInputDefaults,
  refersToDefault,
  splitNodeInputDefaults,
} from "packages/launches/input-defaults";
import { describe, expect, it } from "vitest";

function pipelineOf(inputs: object, nodeInputs: object): Pipeline {
  return toInstance(
    {
      inputs,
      nodes: {
        target: {
          title: "Target",
          execution: "rapid",
          inputs: nodeInputs,
          outputs: {},
        },
      },
    },
    Pipeline
  );
}

const flowInto = (input: string) => ({ flow: { to: "target", input } });

describe("pipeline input defaults on a Node", () => {
  it.each([
    {
      name: "a json value equal to the default",
      type: "json",
      default: '{"a":1}',
      value: '{"a":1}',
    },
    { name: "a string", type: "string", default: "hi", value: "hi" },
    { name: "an integer", type: "integer", default: 5, value: 5 },
    { name: "a falsy boolean", type: "boolean", default: false, value: false },
  ])(
    "leaves out $name and reads it back from the pipeline",
    ({ type, default: fallback, value }) => {
      const pipeline = pipelineOf(
        { given: { type, default: fallback, flows: flowInto("field") } },
        { field: { type } }
      );

      const split = splitNodeInputDefaults(pipeline, "target", {
        field: value,
      });
      const joined = joinNodeInputDefaults(
        pipeline,
        "target",
        split.inputs,
        split.inputDefaults
      );

      expect(split).toEqual({ inputs: {}, inputDefaults: { field: "given" } });
      expect(joined).toEqual({ field: value });
    }
  );

  it.each([
    {
      name: "a string into an integer",
      from: "string",
      to: "integer",
      default: "5",
      value: 5,
    },
    {
      name: "a string into a boolean",
      from: "string",
      to: "boolean",
      default: "x",
      value: true,
    },
    {
      name: "a boolean into a string",
      from: "boolean",
      to: "string",
      default: true,
      value: "1",
    },
    {
      name: "a fractional integer",
      from: "integer",
      to: "integer",
      default: 5.7,
      value: 5,
    },
  ])(
    "reads $name back as the Node held it, left out or kept",
    ({ from, to, default: fallback, value }) => {
      const pipeline = pipelineOf(
        { given: { type: from, default: fallback, flows: flowInto("field") } },
        { field: { type: to } }
      );

      const split = splitNodeInputDefaults(pipeline, "target", {
        field: value,
      });
      const joined = joinNodeInputDefaults(
        pipeline,
        "target",
        split.inputs,
        split.inputDefaults
      );

      expect(joined).toEqual({ field: value });
    }
  );

  it("keeps a value that differs from the default", () => {
    const pipeline = pipelineOf(
      { given: { type: "string", default: "hi", flows: flowInto("field") } },
      { field: { type: "string" } }
    );

    const split = splitNodeInputDefaults(pipeline, "target", {
      field: "other",
    });

    expect(split).toEqual({ inputs: { field: "other" }, inputDefaults: {} });
  });

  it("keeps an input no pipeline input Flows into", () => {
    const pipeline = pipelineOf(
      { given: { type: "string", default: "hi", flows: flowInto("field") } },
      { field: { type: "string" }, lone: { type: "string" } }
    );

    const split = splitNodeInputDefaults(pipeline, "target", {
      field: "hi",
      lone: "hi",
    });

    expect(split).toEqual({
      inputs: { lone: "hi" },
      inputDefaults: { field: "given" },
    });
  });

  it("keeps an input of a pipeline input without a default", () => {
    const pipeline = pipelineOf(
      { given: { type: "string", flows: flowInto("field") } },
      { field: { type: "string" } }
    );

    const split = splitNodeInputDefaults(pipeline, "target", { field: "hi" });

    expect(split).toEqual({ inputs: { field: "hi" }, inputDefaults: {} });
  });

  it("names the pipeline input whose default equals the value among several into one input", () => {
    const pipeline = pipelineOf(
      {
        first: { type: "string", default: "a", flows: flowInto("field") },
        second: { type: "string", default: "b", flows: flowInto("field") },
      },
      { field: { type: "string" } }
    );

    const split = splitNodeInputDefaults(pipeline, "target", { field: "b" });
    const joined = joinNodeInputDefaults(
      pipeline,
      "target",
      split.inputs,
      split.inputDefaults
    );

    expect(split).toEqual({ inputs: {}, inputDefaults: { field: "second" } });
    expect(joined).toEqual({ field: "b" });
  });

  it("leaves out a reference to a pipeline input the pipeline lacks", () => {
    const pipeline = pipelineOf({}, { field: { type: "string" } });

    const joined = joinNodeInputDefaults(
      pipeline,
      "target",
      { kept: "x" },
      { field: "gone" }
    );

    expect(joined).toEqual({ kept: "x" });
  });
});

describe("Launch inputs given by their default", () => {
  it.each([
    { type: "boolean", refers: true },
    { type: "integer", refers: true },
    { type: "float", refers: true },
    { type: "string", refers: true },
    { type: "string[]", refers: true },
    { type: "json", refers: true },
    { type: "image", refers: false },
    { type: "image[]", refers: false },
    { type: "video", refers: false },
    { type: "audio", refers: false },
    { type: "archive", refers: false },
  ] as const)("$type refers to its default: $refers", ({ type, refers }) => {
    expect(refersToDefault(type)).toBe(refers);
  });
});
