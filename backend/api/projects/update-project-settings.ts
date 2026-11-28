import api from "app/api";
import mongo from "app/mongo";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { Project } from "models/project";
import { User } from "models/user";
import {
  checkProjectAccess,
  checkProjectOwner,
  cleanProjectTeam,
  PROJECT_ACCESS_FIELDS,
  withTeamNames,
} from "packages/projects/access";
import { checkLogged, handle, toModel } from "utils/http";
import { ProjectSettings } from "./models/project-settings";

api.post(
  "/api/projects/:_id/settings",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    checkLogged(currentUser);

    const project = toModel(
      await mongo.projects.findOne(
        {
          _id,
        },
        {
          projection: PROJECT_ACCESS_FIELDS,
        }
      ),
      Project
    );
    await checkProjectAccess(currentUser, project);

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
      checkProjectOwner(currentUser, project);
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
