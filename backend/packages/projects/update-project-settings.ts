import mongo from "app/mongo";
import { toPlain } from "utils/transform";
import { Project } from "models/project";
import { ProjectSettings } from "models/project-settings";
import { User } from "models/user";
import { checkProject } from "packages/access/projects";
import { keepProjectVersions } from "packages/deploy/cleanup";
import { createLogger } from "utils/logger";
import { cleanProjectTeam, withTeamNames } from "./teams";

const logger = createLogger("project-settings");

/**
 * Moves a Project to a group and/or another Team, and sets how many versions
 * each of its Deploy addresses keeps (`keepDeploys`, #786) and its SLA
 * (`slaSeconds`, #1180). The caller has loaded the Project for `edit` with
 * `loadProject`, `keepDeploys` and `slaSeconds` included; changing its Team
 * also needs `transfer`, and changing its SLA `editSla`. A changed `keepDeploys` cleans up
 * every address of the Project at once; a failure there is logged, and the
 * next deploy cleans up again. Returns the changed fields, `team: null` when
 * it became personal.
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

  // left out keeps the setting; null keeps every version
  const keep = settings.keepDeploys;
  const changesKeep =
    keep !== undefined && (keep ?? null) !== (project.keepDeploys ?? null);
  if (keep !== undefined) {
    update.keepDeploys = keep ?? null;
  }

  // an SLA sent unchanged is not written: a locked Project's other settings
  // can be saved with it, and it can't undo an admin's change made meanwhile
  const sla = settings.slaSeconds;
  const changesSla =
    sla !== undefined && (sla ?? null) !== (project.slaSeconds ?? null);
  if (changesSla) {
    await checkProject(currentUser, project, "editSla");
    update.slaSeconds = sla ?? null;
  }

  const plain = toPlain(update);
  const unset: Record<string, ""> = {};
  if (changesTeam && !update.team) {
    delete plain["team"];
    unset.team = "";
  }
  if (keep === null) {
    delete plain["keepDeploys"];
    unset.keepDeploys = "";
  }
  if (changesSla && sla === null) {
    delete plain["slaSeconds"];
    unset.slaSeconds = "";
  }
  await mongo.projects.updateOne(
    { _id },
    { $set: plain, ...(Object.keys(unset).length && { $unset: unset }) }
  );

  if (changesKeep && keep) {
    try {
      await keepProjectVersions(_id, keep);
    } catch (e) {
      logger.error(
        { project: _id, error: e instanceof Error ? e.message : String(e) },
        "Can't clean up Deploy versions"
      );
    }
  }
  if (update.team) {
    await withTeamNames([update]);
  }
  return update;
}
