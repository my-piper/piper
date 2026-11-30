import { deployFixture } from "../../fixtures/deploy";
import { DataError } from "core-kit/types/errors";
import { launchInputs } from "packages/mcp/launch-inputs";
import { describe, expect, it } from "vitest";

const deploy = deployFixture({
  slug: "summarizer",
  inputs: {
    text: { type: "string" },
    count: { type: "integer" },
    enabled: { type: "boolean" },
    ratio: { type: "float" },
    tags: { type: "string[]" },
    frames: { type: "image" },
    shots: { type: "image[]" },
    options: { type: "json" },
  },
});

describe("launchInputs", () => {
  it("converts tool arguments to launch inputs", () => {
    const args = {
      text: "hello",
      count: 3,
      enabled: true,
      ratio: 0.5,
      tags: ["a", "b"],
      frames: "https://cdn.test/a.png",
      shots: ["https://cdn.test/a.png", "https://cdn.test/b.png"],
      options: { depth: 2 },
    };

    const inputs = launchInputs(deploy, args);

    expect(inputs).toEqual({
      text: "hello",
      count: 3,
      enabled: true,
      ratio: 0.5,
      tags: "a|b",
      frames: "https://cdn.test/a.png",
      shots: "https://cdn.test/a.png|https://cdn.test/b.png",
      options: '{"depth":2}',
    });
  });

  it("leaves out a null value, so the input's default applies", () => {
    const inputs = launchInputs(deploy, { text: null, count: 1 });

    expect(inputs).toEqual({ count: 1 });
  });

  it.each([{ args: undefined }, { args: null }])(
    "takes no arguments as no inputs: $args",
    ({ args }) => {
      const inputs = launchInputs(deploy, args);

      expect(inputs).toEqual({});
    }
  );

  it.each([
    { args: ["text"], message: "Tool arguments must be an object" },
    { args: { other: 1 }, message: "Deploy summarizer has no input other" },
    { args: { text: { a: 1 } }, message: "Input text must be a string" },
    { args: { count: [1] }, message: "Input count must be an integer" },
    { args: { count: "abc" }, message: "Input count must be an integer" },
    { args: { count: 1.5 }, message: "Input count must be an integer" },
    { args: { enabled: "false" }, message: "Input enabled must be a boolean" },
    { args: { ratio: "0.5" }, message: "Input ratio must be a number" },
    { args: { frames: 5 }, message: "Input frames must be a URL" },
    { args: { tags: "a" }, message: "Input tags must be an array of strings" },
    {
      args: { tags: ["a", 1] },
      message: 'Input tags must be an array of strings without "|"',
    },
    {
      args: { tags: ["a|b"] },
      message: 'Input tags must be an array of strings without "|"',
    },
  ])("rejects $args", ({ args, message }) => {
    const convert = () => launchInputs(deploy, args);

    expect(convert).toThrow(DataError);
    expect(convert).toThrow(message);
  });
});
