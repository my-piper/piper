import { DataError, NotFoundError } from "core-kit/types/errors";
import { User } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  users: { findOne: vi.fn(), updateOne: vi.fn() },
}));

vi.mock("app/mongo", () => ({ default: { users: doubles.users } }));

const { unlinkIdentity } = await import("packages/users/unlink-identity");

const USER = new User({ _id: "owner-user" });
const OIDC = { provider: "oidc", subject: "s-1", email: "o@example.com" };

beforeEach(() => {
  doubles.users.updateOne.mockResolvedValue({ modifiedCount: 1 });
});

describe("disconnecting an identity", () => {
  it("removes a connected identity of a user with a password", async () => {
    doubles.users.findOne.mockResolvedValue({
      password: "hash",
      identities: [OIDC],
    });

    await unlinkIdentity(USER, "oidc");

    expect(doubles.users.updateOne).toHaveBeenCalledWith(
      { _id: "owner-user" },
      { $pull: { identities: { provider: "oidc" } } }
    );
  });

  it("answers not found for a provider that is not connected", async () => {
    doubles.users.findOne.mockResolvedValue({
      password: "hash",
      identities: [],
    });

    const unlinking = unlinkIdentity(USER, "oidc");

    await expect(unlinking).rejects.toBeInstanceOf(NotFoundError);
    await expect(unlinking).rejects.toThrow("No such connected account");
    expect(doubles.users.updateOne).not.toHaveBeenCalled();
  });

  it("keeps the only way to sign in", async () => {
    doubles.users.findOne.mockResolvedValue({ identities: [OIDC] });

    const unlinking = unlinkIdentity(USER, "oidc");

    await expect(unlinking).rejects.toBeInstanceOf(DataError);
    await expect(unlinking).rejects.toThrow(
      "Set a password before disconnecting your only way to sign in"
    );
    expect(doubles.users.updateOne).not.toHaveBeenCalled();
  });
});
