import { NotFoundError } from "core-kit/types/errors";
import { User, UserRole } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({ teams: { findOne: vi.fn() } }));

vi.mock("app/mongo", () => ({ default: { teams: doubles.teams } }));

const { getTeam } = await import("packages/teams/get-team");

const TEAM = { _id: "team-1", name: "Writers", members: ["member-user"] };

beforeEach(() => {
  doubles.teams.findOne.mockResolvedValue(TEAM);
});

describe("getting a Team", () => {
  it.each([
    { caller: "a member", user: new User({ _id: "member-user" }) },
    {
      caller: "an admin",
      user: new User({ _id: "admin-user", roles: [UserRole.admin] }),
    },
  ])("shows it to $caller", async ({ user }) => {
    const team = await getTeam(user, "team-1");

    expect(team).toMatchObject(TEAM);
    expect(doubles.teams.findOne).toHaveBeenCalledWith({ _id: "team-1" });
  });

  it("hides it from other users", async () => {
    const user = new User({ _id: "other-user" });

    const getting = getTeam(user, "team-1");

    await expect(getting).rejects.toBeInstanceOf(NotFoundError);
  });

  it("answers not found for a missing Team", async () => {
    doubles.teams.findOne.mockResolvedValue(null);

    const getting = getTeam(new User({ _id: "member-user" }), "team-1");

    await expect(getting).rejects.toBeInstanceOf(NotFoundError);
  });
});
