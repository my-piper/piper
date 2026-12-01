import { describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({ projects: { find: vi.fn() } }));

vi.mock("app/mongo", () => ({ default: { projects: doubles.projects } }));

const { copyTitle, freeCopyTitle } = await import("packages/projects/titles");

describe("copy titles", () => {
  it.each([
    { title: "Report", n: 1, expected: "Report (copy)" },
    { title: "Report", n: 2, expected: "Report (copy 2)" },
    { title: "Report", n: 12, expected: "Report (copy 12)" },
    {
      title: "é".repeat(160),
      n: 1,
      expected: "é".repeat(153) + " (copy)",
    },
    {
      title: "x".repeat(160),
      n: 10,
      expected: "x".repeat(150) + " (copy 10)",
    },
  ])("names copy $n of $title.length chars", ({ title, n, expected }) => {
    const copy = copyTitle(title, n);

    expect(copy).toBe(expected);
    expect([...copy].length).toBeLessThanOrEqual(160);
  });

  it("defaults to the first copy", () => {
    expect(copyTitle("Report")).toBe("Report (copy)");
  });

  it("takes the first copy title the owner does not have", async () => {
    const taken = ["Report (copy)", "Report (copy 2)"];
    doubles.projects.find.mockImplementation((query: { title: string }) => ({
      limit: () => ({
        toArray: async () =>
          taken.includes(query.title) ? [{ _id: "x" }] : [],
      }),
    }));

    const title = await freeCopyTitle("Report", "owner-user");

    expect(title).toBe("Report (copy 3)");
    expect(doubles.projects.find).toHaveBeenCalledWith(
      { "createdBy._id": "owner-user", title: "Report (copy 3)" },
      expect.objectContaining({ projection: { _id: 1 } })
    );
  });
});
