import { deployStore, seedVersion } from "../../helpers/deploy-store";
import { toPlain } from "utils/transform";
import { NotFoundError } from "types/errors";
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
  deployStore.clear();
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

// three versions at owner-user/api, the oldest current after a rollback
function seedApi(project = "project-1") {
  return [1, 2, 3].map((day, index) =>
    seedVersion(
      {
        prefix: "owner-user",
        slug: "api",
        project: { _id: project },
        deployedAt: new Date(Date.UTC(2026, 0, day)).toISOString(),
      },
      { current: index === 0 }
    )
  );
}

describe("keeping the last versions of each Deploy", () => {
  it("sets keepDeploys and cleans up every address of the Project", async () => {
    const [first, second, third] = seedApi();
    const settings = new ProjectSettings({ group: "", keepDeploys: 2 });

    const update = await updateProjectSettings(OWNER, teamProject(), settings);

    expect(update.keepDeploys).toBe(2);
    expect(doubles.projects.updateOne).toHaveBeenCalledWith(
      { _id: "project-1" },
      { $set: expect.objectContaining({ keepDeploys: 2 }) }
    );
    expect([...deployStore.stored.keys()].sort()).toEqual(
      [first, third].sort()
    );
    expect(deployStore.addresses.get("owner-user/api")).toMatchObject({
      current: first,
      versions: [first, third],
    });
    expect(deployStore.stored.has(second)).toBe(false);
  });

  it("keeps every version again when set to null", async () => {
    const versions = seedApi();
    const project = new Project({ ...teamProject(), keepDeploys: 2 });
    const settings = new ProjectSettings({ group: "", keepDeploys: null });

    const update = await updateProjectSettings(OWNER, project, settings);

    expect(update.keepDeploys).toBeNull();
    expect(doubles.projects.updateOne).toHaveBeenCalledWith(
      { _id: "project-1" },
      {
        $set: expect.not.objectContaining({ keepDeploys: expect.anything() }),
        $unset: { keepDeploys: "" },
      }
    );
    expect([...deployStore.stored.keys()]).toEqual(versions);
  });

  it("leaves the setting and the versions when keepDeploys is left out", async () => {
    const versions = seedApi();
    const project = new Project({ ...teamProject(), keepDeploys: 2 });
    const settings = new ProjectSettings({ group: "" });

    const update = await updateProjectSettings(OWNER, project, settings);

    expect(update.keepDeploys).toBeUndefined();
    expect(doubles.projects.updateOne.mock.calls[0][1].$set).not.toHaveProperty(
      "keepDeploys"
    );
    expect([...deployStore.stored.keys()]).toEqual(versions);
  });

  it("cleans up only the Project's own addresses", async () => {
    const others = seedApi("project-2");
    const settings = new ProjectSettings({ group: "", keepDeploys: 2 });

    await updateProjectSettings(OWNER, teamProject(), settings);

    expect([...deployStore.stored.keys()]).toEqual(others);
  });
});
