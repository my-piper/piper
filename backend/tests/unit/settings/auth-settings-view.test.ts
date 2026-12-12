import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  users: { find: vi.fn() },
  cursor: { toArray: vi.fn() },
}));

vi.mock("app/mongo", () => ({ default: { users: doubles.users } }));
vi.mock("packages/settings/auth-settings", () => ({
  loadAuthSettings: vi.fn(),
}));

const { AuthLockout } = await import("models/settings");
const { defaultAuthSettings } = await import("packages/settings/defaults");
const { authSettingsView } = await import(
  "packages/settings/describe-auth-settings"
);
const { toPlain } = await import("utils/transform");

const lockout = new AuthLockout({
  ssoOnly: 0,
  passwordOnly: 0,
  ssoLinked: 0,
  ssoStale: 0,
});

function changedBy(updatedBy?: string) {
  const settings = defaultAuthSettings();
  settings.updatedAt = new Date("2026-11-30T10:41:02.000Z");
  settings.updatedBy = updatedBy;
  return settings;
}

beforeEach(() => {
  doubles.users.find.mockReturnValue(doubles.cursor);
  doubles.cursor.toArray.mockResolvedValue([]);
});

describe("who changed the auth settings", () => {
  it("names the admin by their current name", async () => {
    doubles.cursor.toArray.mockResolvedValue([
      { _id: "7c15678976", name: "Anna" },
    ]);

    const view = await authSettingsView(changedBy("7c15678976"), lockout);

    expect(toPlain(view)["updatedBy"]).toEqual({
      _id: "7c15678976",
      name: "Anna",
    });
  });

  it("keeps only the id of a deleted admin", async () => {
    const view = await authSettingsView(changedBy("gone"), lockout);

    expect(toPlain(view)["updatedBy"]).toEqual({ _id: "gone" });
  });

  it.each(["cli", "env"])("passes %s on as the id", async (by) => {
    const view = await authSettingsView(changedBy(by), lockout);

    expect(toPlain(view)["updatedBy"]).toEqual({ _id: by });
  });

  it("names nobody and looks nobody up while nothing was saved", async () => {
    const view = await authSettingsView(changedBy(), lockout);

    expect(toPlain(view)["updatedBy"]).toBeUndefined();
    expect(doubles.users.find).not.toHaveBeenCalled();
  });
});
