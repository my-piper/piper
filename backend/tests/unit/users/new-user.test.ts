import { newUserIds } from "packages/users/new-user";
import { describe, expect, it } from "vitest";

describe("identifiers of a new account", () => {
  it("are 10 lowercase hex characters, the prefix being the ID", () => {
    const ids = newUserIds();

    expect(ids._id).toMatch(/^[0-9a-f]{10}$/);
    expect(ids.prefix).toBe(ids._id);
  });

  it("differ between accounts", () => {
    const first = newUserIds();
    const second = newUserIds();

    expect(second._id).not.toBe(first._id);
  });
});
