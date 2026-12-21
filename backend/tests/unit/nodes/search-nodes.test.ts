import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  nodes: { find: vi.fn() },
  nodesCursor: { toArray: vi.fn() },
}));

vi.mock("app/mongo", () => ({
  default: { nodes: doubles.nodes },
}));

const { listNodes } = await import("packages/nodes/list-nodes");

beforeEach(() => {
  doubles.nodes.find.mockReturnValue(doubles.nodesCursor);
  doubles.nodesCursor.toArray.mockResolvedValue([]);
});

describe("searching the Node catalog", () => {
  it("matches the search text literally, not as a pattern", async () => {
    await listNodes({ search: "a.b(", accepts: [] });

    const [query] = doubles.nodes.find.mock.calls[0];
    const pattern: RegExp = query.title.$regex;
    expect(pattern.flags).toBe("i");
    expect(pattern.test("A.B( node")).toBe(true);
    expect(pattern.test("axb( node")).toBe(false);
  });

  it("finds the Script Node only by its literal title", async () => {
    const literal = await listNodes({ search: "scr", accepts: [] });
    const pattern = await listNodes({ search: "s.ript", accepts: [] });

    expect(literal.map(({ _id }) => _id)).toEqual(["script"]);
    expect(pattern).toEqual([]);
  });

  it("finds the Script Node by its English title only", async () => {
    const english = await listNodes({ search: "Script", accepts: [] });
    const russian = await listNodes({ search: "Скрипт", accepts: [] });

    expect(english.map(({ _id }) => _id)).toEqual(["script"]);
    expect(russian).toEqual([]);
  });

  it("answers an invalid pattern without throwing", async () => {
    const nodes = await listNodes({ search: "(", accepts: [] });

    expect(nodes).toEqual([]);
  });
});
