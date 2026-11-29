import api from "app/api";
import mongo from "app/mongo";
import { toPlain } from "core-kit/packages/transform";
import { Project } from "models/project";
import { showProjectEnvironment } from "packages/environment/project-environment";
import { checkProjectAccess, withTeamNames } from "packages/projects/access";
import { checkLogged, handle, toModel } from "utils/http";

api.get(
  "/api/projects/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);

    const project = toModel(await mongo.projects.findOne({ _id }), Project);
    await checkProjectAccess(currentUser, project);
    await withTeamNames([project]);

    if (project.environment) {
      project.environment = showProjectEnvironment(project.environment);
    }

    return toPlain(project);
  })
);
