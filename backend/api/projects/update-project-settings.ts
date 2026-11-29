import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { Project } from "models/project";
import { User } from "models/user";
import { checkProject, loadProject } from "packages/access";
import { cleanProjectTeam, withTeamNames } from "packages/projects/teams";
import { handle } from "utils/http";
import { ProjectSettings } from "./models/project-settings";

api.post(
  "/api/projects/:_id/settings",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    const project = await loadProject(currentUser, _id, "edit");

    const settings = toInstance(body, ProjectSettings);
    await validate(settings);

    const update = new Project({
      // empty value removes the project from its group
      group: settings.group?.trim() || null,
      updatedBy: (() => {
        const { _id } = currentUser;
        return new User({ _id });
      })(),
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
      return { ...plain, team: null };
    }

    await mongo.projects.updateOne({ _id }, { $set: plain });
    if (update.team) {
      await withTeamNames([update]);
      return toPlain(update);
    }
    return plain;
  })
);
