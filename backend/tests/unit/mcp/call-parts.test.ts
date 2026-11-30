import { BlockedCalls } from "packages/mcp/blocked-calls";
import { callComment } from "packages/mcp/call-comment";
import { progressReporter, ToolProgress } from "packages/mcp/progress";
import { describe, expect, it, vi } from "vitest";

describe("BlockedCalls", () => {
  it("lets calls in up to its cap and again once one leaves", () => {
    const blocked = new BlockedCalls(2);

    const entered = [
      blocked.tryEnter(),
      blocked.tryEnter(),
      blocked.tryEnter(),
    ];
    blocked.leave();
    const again = blocked.tryEnter();

    expect(entered).toEqual([true, true, false]);
    expect(again).toBe(true);
    expect(blocked.size).toBe(2);
  });
});

describe("progressReporter", () => {
  it("sends the first progress and then only more Nodes done", () => {
    const sent: ToolProgress[] = [];
    const report = progressReporter((progress) => sent.push(progress));

    report({ done: 0, total: 3, nodes: [] });
    report({ done: 0, total: 3, nodes: [] });
    report({ done: 2, total: 3, nodes: [] });
    report({ done: 1, total: 3, nodes: [] });

    expect(sent).toEqual([
      { progress: 0, total: 3, message: "0 of 3 nodes done" },
      { progress: 2, total: 3, message: "2 of 3 nodes done" },
    ]);
  });
});

describe("callComment", () => {
  it.each([
    {
      caller: { userAgent: "claude-code/2.0", ip: "203.0.113.7" },
      comment: "MCP call (claude-code/2.0) from 203.0.113.7",
    },
    {
      caller: { ip: "203.0.113.7" },
      comment: "MCP call (unknown) from 203.0.113.7",
    },
    {
      caller: { userAgent: "a".repeat(200), ip: "::1" },
      comment: `MCP call (${"a".repeat(120)}) from ::1`,
    },
  ])("names the launch $comment", ({ caller, comment }) => {
    const named = callComment(caller);

    expect(named).toBe(comment);
  });
});

describe("MCP settings", () => {
  it.each([
    { value: undefined, expected: 100 },
    { value: "0", expected: 0 },
    { value: "25", expected: 25 },
    { value: "-1", expected: 100 },
    { value: "many", expected: 100 },
    { value: "2.5", expected: 100 },
  ])(
    "takes MCP_MAX_BLOCKED=$value as $expected",
    async ({ value, expected }) => {
      vi.resetModules();
      vi.stubEnv("MCP_MAX_BLOCKED", value);

      const { MCP_MAX_BLOCKED } = await import("consts/mcp");

      expect(MCP_MAX_BLOCKED).toBe(expected);
    }
  );

  it("replaces a zero call timeout with the default", async () => {
    vi.resetModules();
    vi.stubEnv("MCP_CALL_TIMEOUT", "0");

    const { MCP_CALL_TIMEOUT } = await import("consts/mcp");

    expect(MCP_CALL_TIMEOUT).toBe(300_000);
  });
});
