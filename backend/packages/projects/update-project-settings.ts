import mongo from "app/mongo";
import { toPlain } from "core-kit/packages/transform";
import { Project } from "models/project";
import { ProjectSettings } from "models/project-settings";
import { User } from "models/user";
import { checkProject } from "packages/access/projects";
import { cleanProjectTeam, withTeamNames } from "./teams";

/**
 * Moves a Project to a group and/or another Team. The caller has loaded the
 * Project for `edit` with `loadProject`; changing its Team also needs
 * `transfer`. Returns the changed fields, `team: null` when it became
 * personal.
 */
export async function updateProjectSettings(
  currentUser: User,
  project: Project,
  settings: ProjectSettings
): Promise<Project> {
  const { _id } = project;
  const update = new Project({
    // empty value removes the project from its group
    group: settings.group?.trim() || null,
    updatedBy: new User({ _id: currentUser._id }),
    updatedAt: new Date(),
  });

  // only the owner and admins move the project to another Team or out of it
  // a team sent unchanged is no change, so members can save the settings
  const changesTeam =
    settings.team !== undefined &&
    (settings.team?._id ?? null) !== (project.team?._id ?? null);
  if (changesTeam) {
    await checkProject(currentUser, project, "transfer");
    update.team = await cleanProjectTeam(currentUser, settings.team);
  }

  const plain = toPlain(update);
  if (changesTeam && !update.team) {
    delete plain["team"];
    await mongo.projects.updateOne(
      { _id },
      { $set: plain, $unset: { team: "" } }
    );
    return update;
  }

  await mongo.projects.updateOne({ _id }, { $set: plain });
  if (update.team) {
    await withTeamNames([update]);
  }
  return update;
}
