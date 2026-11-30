import { toInstance } from "core-kit/packages/transform";
import { Deploy } from "models/deploy";
import { deployFixture } from "../../fixtures/deploy";
import {
  deployTools,
  toolDescription,
  toolNames,
  toolTitle,
} from "packages/mcp/deploy-tools";
import { inputSchema } from "packages/mcp/input-schema";
import { LAUNCH_TOOL_NAMES } from "packages/mcp/launch-tool-names";
import { outputSchema } from "packages/mcp/output-schema";
import { describe, expect, it } from "vitest";

describe("toolNames", () => {
  it("names a tool by its slug, suffixing every colliding one by its address", () => {
    const deploys = [
      { prefix: "alice", slug: "summarizer" },
      { prefix: "bob", slug: "summarizer" },
      { prefix: null, slug: "summarizer" },
      { prefix: "alice", slug: "translator" },
      { prefix: "alice", slug: "get_launch" },
    ];

    const names = toolNames(deploys);

    expect(names).toEqual([
      "summarizer__a481fa10",
      "summarizer__01ea2cee",
      "summarizer__8a435271",
      "translator",
      "get_launch__411580e9",
    ]);
  });

  it("keeps a Deploy's name however the list around it changes", () => {
    const alice = { prefix: "alice", slug: "summarizer" };

    const names = [
      toolNames([alice, { prefix: "bob", slug: "summarizer" }])[0],
      toolNames([{ prefix: null, slug: "summarizer" }, alice])[1],
    ];

    expect(names).toEqual(["summarizer__a481fa10", "summarizer__a481fa10"]);
  });

  it("suffixes a slug that reads like another Deploy's suffixed name", () => {
    const deploys = [
      { prefix: "alice", slug: "summarizer" },
      { prefix: "bob", slug: "summarizer" },
      { prefix: null, slug: "summarizer__a481fa10" },
    ];

    const names = toolNames(deploys);

    expect(new Set(names).size).toBe(3);
    expect(names.slice(0, 2)).toEqual([
      "summarizer__a481fa10",
      "summarizer__01ea2cee",
    ]);
    expect(names[2]).toMatch(/^summarizer__a481fa10__[0-9a-f]{8}$/);
  });

  it("never takes a launch tool name", () => {
    const deploys = LAUNCH_TOOL_NAMES.map((slug) => ({ prefix: null, slug }));

    const names = toolNames(deploys);

    expect(names.filter((name) => LAUNCH_TOOL_NAMES.includes(name))).toEqual(
      []
    );
  });
});

describe("toolTitle", () => {
  it.each([
    { title: "Summarizer", expected: "Summarizer" },
    { title: "", expected: "summarizer" },
  ])("is the Project's title or the slug: $title", ({ title, expected }) => {
    const deploy = deployFixture({ slug: "summarizer", title });

    const result = toolTitle(deploy);

    expect(result).toBe(expected);
  });
});

describe("toolDescription", () => {
  it("is the pipeline's description", () => {
    const deploy = deployFixture({ description: "  Summarizes a text.  " });

    const description = toolDescription(deploy);

    expect(description).toBe("Summarizes a text.");
  });

  it.each([
    {
      inputs: {
        count: { type: "integer", order: 2 },
        text: { type: "string", required: true, order: 1 },
      },
      expected:
        'Runs the Piper pipeline "Summarizer" and returns its outputs. Inputs: text (string, required), count (integer).',
    },
    {
      inputs: {},
      expected:
        'Runs the Piper pipeline "Summarizer" and returns its outputs. It takes no inputs.',
    },
  ])(
    "is built from the inputs without one: $inputs",
    ({ inputs, expected }) => {
      const deploy = deployFixture({ description: " ", inputs });

      const description = toolDescription(deploy);

      expect(description).toBe(expected);
    }
  );
});

describe("a Deploy without pipeline or project", () => {
  it("is still described", () => {
    const deploy = toInstance({ _id: "bare", slug: "bare" }, Deploy);

    const [{ tool }] = deployTools([deploy]);

    expect(tool).toEqual({
      name: "bare",
      title: "bare",
      description:
        'Runs the Piper pipeline "bare" and returns its outputs. It takes no inputs.',
      inputSchema: { type: "object", properties: {} },
      outputSchema: outputSchema(deploy),
      annotations: { readOnlyHint: false, openWorldHint: true },
    });
  });
});

describe("deployTools", () => {
  it("describes each listed Deploy as a tool", () => {
    const alice = deployFixture({
      prefix: "alice",
      slug: "summarizer",
      title: "Alice's summarizer",
      description: "Summarizes a text.",
      inputs: { text: { type: "string", required: true } },
      outputs: { summary: { type: "string" } },
    });
    const bob = deployFixture({ prefix: "bob", slug: "summarizer" });

    const tools = deployTools([alice, bob]);

    expect(tools).toEqual([
      {
        deploy: alice,
        tool: {
          name: "summarizer__a481fa10",
          title: "Alice's summarizer",
          description: "Summarizes a text.",
          inputSchema: inputSchema(alice),
          outputSchema: outputSchema(alice),
          annotations: { readOnlyHint: false, openWorldHint: true },
        },
      },
      expect.objectContaining({
        deploy: bob,
        tool: expect.objectContaining({ name: "summarizer__01ea2cee" }),
      }),
    ]);
  });
});
