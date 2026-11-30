import { BlockedCalls } from "packages/mcp/blocked-calls";
import { callComment } from "packages/mcp/call-comment";
import { progressReporter, ToolProgress } from "packages/mcp/progress";
import { describe, expect, it } from "vitest";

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
