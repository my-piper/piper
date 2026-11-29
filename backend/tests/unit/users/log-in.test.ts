import bcrypt from "bcrypt";
import { DataError } from "core-kit/types/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({ users: { findOne: vi.fn() } }));

vi.mock("app/mongo", () => ({ default: { users: doubles.users } }));

const { logIn } = await import("packages/users/log-in");

let hash: string;

beforeEach(async () => {
  hash = await bcrypt.hash("right-password", 4);
});

describe("logging in", () => {
  it("returns the user's login and email for the right password", async () => {
    doubles.users.findOne.mockResolvedValue({
      _id: "owner-user",
      email: "owner@example.com",
      password: hash,
    });

    const user = await logIn("owner@example.com", "right-password");

    expect(user).toEqual({ _id: "owner-user", email: "owner@example.com" });
    expect(doubles.users.findOne.mock.calls[0][0]).toEqual({
      $or: [{ _id: "owner@example.com" }, { email: "owner@example.com" }],
    });
  });

  it.each([
    {
      name: "an unknown user",
      stored: null,
      message: "Email or password is incorrect",
    },
    {
      name: "a wrong password",
      stored: () => ({ _id: "owner-user", password: hash }),
      message: "Email or password is incorrect",
    },
    {
      name: "a user without a password",
      stored: { _id: "owner-user" },
      message: "You need to reset your password",
    },
  ])("rejects $name", async ({ stored, message }) => {
    doubles.users.findOne.mockResolvedValue(
      typeof stored === "function" ? stored() : stored
    );

    const loggingIn = logIn("owner-user", "wrong-password");

    await expect(loggingIn).rejects.toBeInstanceOf(DataError);
    await expect(loggingIn).rejects.toThrow(message);
  });
});
