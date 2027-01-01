import api from "app/api";
import { toPlain } from "utils/transform";
import { loadProject } from "packages/access";
import { withAccess } from "packages/access/projects";
import { showProjectEnvironment } from "packages/environment/project-environment";
import { withTeamNames } from "packages/projects/teams";
import { withUserNames } from "packages/users/user-names";
import { handle } from "utils/http";

api.get(
  "/api/projects/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    const project = await loadProject(currentUser, _id, "view", "all");
    await withTeamNames([project]);
    await withAccess(currentUser, [project]);
    await withUserNames([project]);
    if (project.lock) {
      await withUserNames([project.lock]);
    }
    if (project.archive) {
      await withUserNames([project.archive]);
    }

    if (project.environment) {
      project.environment = showProjectEnvironment(project.environment);
    }

    return toPlain(project);
  })
);
