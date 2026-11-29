import { NotFoundError } from "core-kit/types/errors";
import { User, UserRole } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({ assets: { deleteOne: vi.fn() } }));

vi.mock("app/mongo", () => ({ default: { assets: doubles.assets } }));

const { deleteAsset } = await import("packages/assets/delete-asset");

const OWNER = new User({ _id: "owner-user" });
const ADMIN = new User({ _id: "admin-user", roles: [UserRole.admin] });

beforeEach(() => {
  doubles.assets.deleteOne.mockResolvedValue({ deletedCount: 1 });
});

describe("deleting an Asset", () => {
  it.each([
    {
      caller: "its creator",
      user: OWNER,
      filter: { _id: "asset-1", "createdBy._id": "owner-user" },
    },
    { caller: "an admin", user: ADMIN, filter: { _id: "asset-1" } },
  ])("lets $caller delete it", async ({ user, filter }) => {
    await deleteAsset(user, "asset-1");

    expect(doubles.assets.deleteOne).toHaveBeenCalledWith(filter);
  });

  it("answers not found when nothing the user may delete matched", async () => {
    doubles.assets.deleteOne.mockResolvedValue({ deletedCount: 0 });

    const deleting = deleteAsset(OWNER, "asset-1");

    await expect(deleting).rejects.toBeInstanceOf(NotFoundError);
  });
});
