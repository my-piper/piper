import { deployFixture } from "../../fixtures/deploy";
import { outputSchema, outputsSchema } from "packages/mcp/output-schema";
import { describe, expect, it } from "vitest";

describe("outputsSchema", () => {
  it("types and titles every output, media as URI strings, none required", () => {
    const deploy = deployFixture({
      outputs: {
        summary: { type: "string", title: "Summary" },
        cover: { type: "image" },
        frames: { type: "image[]", title: "Frames" },
        data: { type: "json" },
        score: { type: "float" },
      },
    });

    const schema = outputsSchema(deploy);

    expect(schema).toEqual({
      type: "object",
      properties: {
        summary: { type: "string", title: "Summary" },
        cover: { type: "string", format: "uri", title: "cover" },
        frames: {
          type: "array",
          items: { type: "string", format: "uri" },
          title: "Frames",
        },
        data: { title: "data" },
        score: { type: "number", title: "score" },
      },
    });
  });

  it("is an empty object schema for a pipeline without outputs", () => {
    const deploy = deployFixture();

    const schema = outputsSchema(deploy);

    expect(schema).toEqual({ type: "object", properties: {} });
  });
});

describe("outputSchema", () => {
  it("describes the launch envelope with the outputs inside", () => {
    const deploy = deployFixture({ outputs: { summary: { type: "string" } } });

    const schema = outputSchema(deploy);

    expect(schema).toEqual({
      type: "object",
      properties: {
        launchId: { type: "string" },
        status: { type: "string", enum: ["finished", "running"] },
        outputs: outputsSchema(deploy),
      },
      required: ["launchId", "status"],
    });
  });
});
