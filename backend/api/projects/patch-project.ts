import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { PatchProject } from "models/patch-project";
import { showProjectEnvironment } from "packages/environment/project-environment";
import { patchProject } from "packages/projects/patch-project";
import { checkLogged, handle } from "utils/http";

/**
 * Answers with what the server stored, so the client takes it as the base of
 * its next delta (#638): the new revision and each field that was written,
 * with the Environment shown as `GET /api/projects/:_id` shows it.
 */
api.patch(
  "/api/projects/:_id/patch/:revision",
  handle(({ currentUser }) => async ({ params: { _id, revision }, body }) => {
    checkLogged(currentUser);

    const request = toInstance(body, PatchProject);
    await validate(request);

    const written = await patchProject(currentUser, _id, revision, request);
    if (written.environment) {
      written.environment = showProjectEnvironment(written.environment);
    }

    return toPlain(written);
  })
);
