import { toPlain } from "core-kit/packages/transform";
import { NotFoundError } from "core-kit/types/errors";
import { Project, ProjectTeam } from "models/project";
import { ProjectSettings } from "models/project-settings";
import { User } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  projects: { updateOne: vi.fn() },
  teams: { findOne: vi.fn(), find: vi.fn() },
  teamsCursor: { toArray: vi.fn() },
}));

vi.mock("app/mongo", () => ({
  default: { projects: doubles.projects, teams: doubles.teams },
}));

const { updateProjectSettings } = await import(
  "packages/projects/update-project-settings"
);

const OWNER = new User({ _id: "owner-user" });
const MEMBER = new User({ _id: "member-user" });

function teamProject() {
  return new Project({
    _id: "project-1",
    createdBy: new User({ _id: "owner-user" }),
    team: new ProjectTeam({ _id: "team-1" }),
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00.000Z") });
  doubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
  doubles.teams.findOne.mockResolvedValue({
    _id: "team-1",
    members: ["owner-user", "member-user"],
  });
  doubles.teams.find.mockReturnValue(doubles.teamsCursor);
  doubles.teamsCursor.toArray.mockResolvedValue([]);
});

describe("changing the settings of a Project", () => {
  it("lets a member move it to a group, keeping its Team", async () => {
    const settings = new ProjectSettings({ group: " Drafts " });

    const update = await updateProjectSettings(MEMBER, teamProject(), settings);

    expect(toPlain(update)).toEqual({
      group: "Drafts",
      updatedBy: { _id: "member-user" },
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    expect(doubles.projects.updateOne).toHaveBeenCalledWith(
      { _id: "project-1" },
      { $set: toPlain(update) }
    );
  });

  it("hides the Project from a member who moves it out of the Team", async () => {
    const settings = new ProjectSettings({ group: "", team: null });

    const updating = updateProjectSettings(MEMBER, teamProject(), settings);

    await expect(updating).rejects.toBeInstanceOf(NotFoundError);
    expect(doubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it("lets the owner make it personal", async () => {
    const settings = new ProjectSettings({ group: "", team: null });

    const update = await updateProjectSettings(OWNER, teamProject(), settings);

    expect(toPlain(update)).toMatchObject({ group: null, team: null });
    expect(doubles.projects.updateOne).toHaveBeenCalledWith(
      { _id: "project-1" },
      {
        $set: {
          group: null,
          updatedBy: { _id: "owner-user" },
          updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        },
        $unset: { team: "" },
      }
    );
  });
});
