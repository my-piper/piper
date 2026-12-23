import { deployFixture } from "../../fixtures/deploy";
import { inputSchema } from "packages/mcp/input-schema";
import { describe, expect, it } from "vitest";

describe("inputSchema", () => {
  it.each([
    { type: "boolean", expected: { type: "boolean" } },
    { type: "integer", expected: { type: "integer" } },
    { type: "float", expected: { type: "number" } },
    { type: "string", expected: { type: "string" } },
    {
      type: "string[]",
      expected: { type: "array", items: { type: "string" } },
    },
    { type: "json", expected: {} },
    { type: "image", expected: { type: "string", format: "uri" } },
    { type: "audio", expected: { type: "string", format: "uri" } },
    { type: "video", expected: { type: "string", format: "uri" } },
    { type: "archive", expected: { type: "string", format: "uri" } },
    {
      type: "image[]",
      expected: { type: "array", items: { type: "string", format: "uri" } },
    },
  ])("maps a $type input", ({ type, expected }) => {
    const deploy = deployFixture({ inputs: { value: { type } } });

    const schema = inputSchema(deploy);

    // an untitled input is titled by its id, as on a Deploy Node
    expect(schema.properties.value).toEqual({ ...expected, title: "value" });
  });

  it("requires an input of a strict Deploy without offering its default", () => {
    const deploy = deployFixture({
      strictInputs: true,
      inputs: { topic: { type: "string", required: true, default: "Cats" } },
    });

    const schema = inputSchema(deploy);

    expect(schema).toEqual({
      type: "object",
      properties: { topic: { type: "string", title: "topic" } },
      required: ["topic"],
    });
  });

  it("keeps title, description, limits, default and required", () => {
    const deploy = deployFixture({
      inputs: {
        count: {
          type: "integer",
          title: "Count",
          description: "How many",
          required: true,
          min: 1,
          max: 10,
          step: 1,
        },
        ratio: { type: "float", min: 0, max: 1, default: 0.5 },
      },
    });

    const schema = inputSchema(deploy);

    expect(schema).toEqual({
      type: "object",
      properties: {
        count: {
          type: "integer",
          title: "Count",
          description: "How many",
          minimum: 1,
          maximum: 10,
        },
        ratio: {
          type: "number",
          title: "ratio",
          minimum: 0,
          maximum: 1,
          default: 0.5,
        },
      },
      required: ["count"],
    });
  });

  it.each([
    {
      input: { type: "string", enum: ["short", "long"] },
      expected: { type: "string", title: "value", enum: ["short", "long"] },
    },
    {
      input: {
        type: "string",
        enum: ["raw", "png|PNG", "1:1 <Square>", "4:3|Photo <Wide>"],
        default: "png|PNG",
      },
      expected: {
        type: "string",
        title: "value",
        enum: ["raw", "png", "1:1", "4:3"],
        default: "png",
      },
    },
    {
      input: { type: "string", enum: ["hd|HD <Fast>", "hd|HD <Best>"] },
      expected: { type: "string", title: "value", enum: ["hd"] },
    },
    {
      input: { type: "string", enum: ["short", "long"], freeform: true },
      expected: { type: "string", title: "value" },
    },
    {
      input: { type: "string", min: 1, max: 5 },
      expected: { type: "string", title: "value" },
    },
  ])("limits a string by $input", ({ input, expected }) => {
    const deploy = deployFixture({ inputs: { value: input } });

    const schema = inputSchema(deploy);

    expect(schema.properties.value).toEqual(expected);
  });

  it.each([
    {
      input: { type: "string[]", default: "a|b" },
      expected: ["a", "b"],
    },
    { input: { type: "image[]", default: "" }, expected: [] },
    { input: { type: "json", default: '{"a":1}' }, expected: { a: 1 } },
    { input: { type: "boolean", default: false }, expected: false },
    { input: { type: "string", default: "" }, expected: "" },
  ])("gives the default of $input as a tool value", ({ input, expected }) => {
    const deploy = deployFixture({ inputs: { value: input } });

    const schema = inputSchema(deploy);

    expect(schema.properties.value.default).toEqual(expected);
  });

  it.each([
    { input: { type: "string", required: true }, expected: ["value"] },
    {
      input: { type: "string", required: true, default: "" },
      expected: undefined,
    },
    {
      input: { type: "boolean", required: true, default: false },
      expected: undefined,
    },
    {
      input: { type: "json", required: true, default: "{broken" },
      expected: ["value"],
    },
  ])(
    "requires a required input without a usable default: $input",
    ({ input, expected }) => {
      const deploy = deployFixture({ inputs: { value: input } });

      const schema = inputSchema(deploy);

      expect(schema.required).toEqual(expected);
    }
  );

  it("leaves out a json default that doesn't parse", () => {
    const deploy = deployFixture({
      inputs: { value: { type: "json", default: "{broken" } },
    });

    const schema = inputSchema(deploy);

    expect(schema.properties.value).not.toHaveProperty("default");
  });

  it("orders properties by the inputs' order and omits an empty required", () => {
    const deploy = deployFixture({
      inputs: {
        last: { type: "string", order: 2 },
        first: { type: "string", order: 1 },
      },
    });

    const schema = inputSchema(deploy);

    expect(Object.keys(schema.properties)).toEqual(["first", "last"]);
    expect(schema).not.toHaveProperty("required");
  });

  it("is an empty object schema for a pipeline without inputs", () => {
    const deploy = deployFixture();

    const schema = inputSchema(deploy);

    expect(schema).toEqual({ type: "object", properties: {} });
  });
});
