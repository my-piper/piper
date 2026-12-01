import { DataError } from "types/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({ users: { insertOne: vi.fn() } }));

vi.mock("app/mongo", () => ({ default: { users: doubles.users } }));

const { add } = await import("packages/users/add-user");

beforeEach(() => {
  doubles.users.insertOne.mockResolvedValue({ acknowledged: true });
});

describe("adding a user as an admin", () => {
  it("creates an opaque ID that is also the prefix and names the user by their email", async () => {
    const user = await add({ email: "jane.doe@example.com" });
    const [stored] = doubles.users.insertOne.mock.calls[0];

    expect(user._id).toMatch(/^[0-9a-f]{10}$/);
    expect(stored).toMatchObject({
      _id: user._id,
      prefix: user._id,
      name: "jane.doe",
      email: "jane.doe@example.com",
    });
  });

  it("ignores an ID, prefix and legacy ID in the input", async () => {
    const user = await add({
      _id: "chosen-login",
      prefix: "chosen",
      legacyId: "legacy",
      email: "jane@example.com",
    });
    const [stored] = doubles.users.insertOne.mock.calls[0];

    expect(user._id).not.toBe("chosen-login");
    expect(stored._id).toMatch(/^[0-9a-f]{10}$/);
    expect(stored.prefix).toBe(stored._id);
    expect(stored).not.toHaveProperty("legacyId");
  });

  it("keeps a given name", async () => {
    await add({ email: "jane@example.com", name: "Jane Doe" });
    const [stored] = doubles.users.insertOne.mock.calls[0];

    expect(stored.name).toBe("Jane Doe");
  });

  it("reports an existing user", async () => {
    doubles.users.insertOne.mockRejectedValue({ code: 11000 });

    const adding = add({ email: "jane@example.com" });

    await expect(adding).rejects.toBeInstanceOf(DataError);
    await expect(adding).rejects.toThrow("User exists");
  });
});
