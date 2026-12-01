import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  users: { find: vi.fn() },
  cursor: { toArray: vi.fn() },
}));

vi.mock("app/mongo", () => ({ default: { users: doubles.users } }));

const { withUserNames } = await import("packages/users/user-names");

beforeEach(() => {
  doubles.users.find.mockReturnValue(doubles.cursor);
});

describe("user names", () => {
  it("looks every author up once and sets only the id and name", async () => {
    doubles.cursor.toArray.mockResolvedValue([
      { _id: "a", name: "Anna", email: "a@example.com", roles: ["admin"] },
      { _id: "b", name: "Boris", email: "b@example.com" },
    ]);
    const items = [
      { createdBy: { _id: "a" }, updatedBy: { _id: "b" } },
      { createdBy: { _id: "b" } },
      { createdBy: { _id: "a" }, updatedBy: null },
    ];

    const result = await withUserNames(items);

    expect(result).toBe(items);
    expect(JSON.parse(JSON.stringify(result))).toEqual([
      {
        createdBy: { _id: "a", name: "Anna" },
        updatedBy: { _id: "b", name: "Boris" },
      },
      { createdBy: { _id: "b", name: "Boris" } },
      { createdBy: { _id: "a", name: "Anna" }, updatedBy: null },
    ]);
    expect(doubles.users.find).toHaveBeenCalledExactlyOnceWith(
      { _id: { $in: ["a", "b"] } },
      { projection: { _id: 1, name: 1 } }
    );
  });

  it("names who launched an item with the other authors in one lookup", async () => {
    doubles.cursor.toArray.mockResolvedValue([
      { _id: "a", name: "Anna" },
      { _id: "b", name: "Boris" },
    ]);
    const items = [{ createdBy: { _id: "a" }, launchedBy: { _id: "b" } }];

    await withUserNames(items);

    expect(JSON.parse(JSON.stringify(items))).toEqual([
      {
        createdBy: { _id: "a", name: "Anna" },
        launchedBy: { _id: "b", name: "Boris" },
      },
    ]);
    expect(doubles.users.find).toHaveBeenCalledExactlyOnceWith(
      { _id: { $in: ["a", "b"] } },
      { projection: { _id: 1, name: 1 } }
    );
  });

  it("keeps only the id of an unknown user or one without a name", async () => {
    doubles.cursor.toArray.mockResolvedValue([{ _id: "b" }]);
    const items = [
      { createdBy: { _id: "gone", name: "Stale" } },
      { createdBy: { _id: "b" } },
    ];

    await withUserNames(items);

    expect(JSON.parse(JSON.stringify(items))).toEqual([
      { createdBy: { _id: "gone" } },
      { createdBy: { _id: "b" } },
    ]);
  });

  it.each([
    { name: "no items", items: [] },
    { name: "items without authors", items: [{}, { createdBy: null }] },
    { name: "authors without an id", items: [{ createdBy: {} }] },
  ])("does not query for $name", async ({ items }) => {
    await withUserNames(items);

    expect(doubles.users.find).not.toHaveBeenCalled();
  });
});
