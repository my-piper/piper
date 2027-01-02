import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { ProjectSettings } from "models/project-settings";
import { loadProject } from "packages/access";
import { updateProjectSettings } from "packages/projects/update-project-settings";
import { handle } from "utils/http";

api.post(
  "/api/projects/:_id/settings",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    // a Project the user may not edit looks missing, whatever the settings
    const project = await loadProject(currentUser, _id, "edit", {
      keepDeploys: 1,
      slaSeconds: 1,
    });

    const settings = toInstance(body, ProjectSettings);
    await validate(settings);

    return toPlain(await updateProjectSettings(currentUser, project, settings));
  })
);
