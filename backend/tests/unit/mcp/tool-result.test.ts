import { deployFixture } from "../../fixtures/deploy";
import { deploySockets } from "packages/deploy/deploy-sockets";
import {
  errorResult,
  failedResult,
  interruptedResult,
  finishedResult,
  launchOutputs,
  launchResult,
  runningResult,
} from "packages/mcp/tool-result";
import { describe, expect, it } from "vitest";

function outputTypes() {
  return deploySockets(
    deployFixture({
      outputs: {
        summary: { type: "string" },
        frames: { type: "image[]" },
        tags: { type: "string[]" },
        data: { type: "json" },
        done: { type: "boolean" },
        missing: { type: "string" },
      },
    })
  ).outputs;
}

describe("finishedResult", () => {
  it("returns the outputs as structured content and as JSON text", () => {
    // json outputs come parsed, as `stateOf` reads them
    const values = new Map<string, unknown>([
      ["summary", "Short"],
      ["frames", "https://cdn.test/a.png|https://cdn.test/b.png"],
      ["tags", ""],
      ["done", false],
      ["data", { a: 1 }],
    ]);

    const result = finishedResult("launch-1", outputTypes(), values);

    const expected = {
      launchId: "launch-1",
      status: "finished",
      outputs: {
        summary: "Short",
        frames: ["https://cdn.test/a.png", "https://cdn.test/b.png"],
        tags: [],
        done: false,
        data: { a: 1 },
      },
    };
    expect(result).toEqual({
      structuredContent: expected,
      content: [{ type: "text", text: JSON.stringify(expected) }],
    });
  });

  it("keeps a list output that is already an array", () => {
    const values = { tags: ["a", "b"] };

    const outputs = launchOutputs(outputTypes(), values);

    expect(outputs).toEqual({ tags: ["a", "b"] });
  });

  it("leaves out empty and undeclared outputs", () => {
    const values = { summary: null, extra: "x" };

    const outputs = launchOutputs(outputTypes(), values);

    expect(outputs).toEqual({});
  });
});

describe("failedResult", () => {
  it.each([
    {
      errors: ["Node failed: boom", "Retry failed"],
      text: "Launch l-1 failed: Node failed: boom\nRetry failed",
    },
    { errors: [], text: "Launch l-1 failed" },
  ])(
    "is an error naming the launch and its errors $errors",
    ({ errors, text }) => {
      const result = failedResult("l-1", errors);

      expect(result).toEqual({
        isError: true,
        content: [{ type: "text", text }],
      });
    }
  );
});

describe("interruptedResult", () => {
  it("is an error naming the launch", () => {
    const result = interruptedResult("l-1");

    expect(result).toEqual({
      isError: true,
      content: [{ type: "text", text: "Launch l-1 was interrupted" }],
    });
  });
});

describe("errorResult", () => {
  it("is an error with the message", () => {
    const result = errorResult("Launch l-1 is not found");

    expect(result).toEqual({
      isError: true,
      content: [{ type: "text", text: "Launch l-1 is not found" }],
    });
  });
});

describe("runningResult", () => {
  it("names the launch to follow", () => {
    const result = runningResult("launch-1");

    expect(result).toEqual({
      structuredContent: { launchId: "launch-1", status: "running" },
      content: [
        { type: "text", text: '{"launchId":"launch-1","status":"running"}' },
      ],
    });
  });
});

describe("launchResult", () => {
  it("carries any status, for get_launch", () => {
    const result = launchResult({
      launchId: "launch-1",
      status: "interrupted",
    });

    expect(result).toEqual({
      structuredContent: { launchId: "launch-1", status: "interrupted" },
      content: [
        {
          type: "text",
          text: '{"launchId":"launch-1","status":"interrupted"}',
        },
      ],
    });
  });
});
