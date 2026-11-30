import { User } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  assets: { aggregate: vi.fn() },
  cursor: { toArray: vi.fn() },
}));

vi.mock("app/mongo", () => ({
  default: { assets: doubles.assets },
}));

const { listAssetFolders } = await import("packages/assets/list-asset-folders");

const USER = new User({ _id: "user-1" });

beforeEach(() => {
  doubles.assets.aggregate.mockReturnValue(doubles.cursor);
  doubles.cursor.toArray.mockResolvedValue([{ folders: ["covers"] }]);
});

describe("listing Asset folders", () => {
  it("filters by the project id Assets store", async () => {
    const folders = await listAssetFolders(USER, { project: "project-1" });

    const [[{ $match }]] = doubles.assets.aggregate.mock.calls[0];
    expect($match).toEqual({
      "createdBy._id": "user-1",
      folder: { $ne: null },
      project: "project-1",
    });
    expect(folders).toEqual(["covers"]);
  });
});
