import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { loadProject } from "packages/access";
import { showProjectEnvironment } from "packages/environment/project-environment";
import { withTeamNames } from "packages/projects/teams";
import { handle } from "utils/http";

api.get(
  "/api/projects/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    const project = await loadProject(currentUser, _id, "view", "all");
    await withTeamNames([project]);

    if (project.environment) {
      project.environment = showProjectEnvironment(project.environment);
    }

    return toPlain(project);
  })
);
