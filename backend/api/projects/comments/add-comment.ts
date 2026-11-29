import api from "app/api";
import { mapTo, toPlain, validate } from "core-kit/packages/transform";
import { ProjectComment } from "models/project";
import { loadProject } from "packages/access";
import { addProjectComment } from "packages/projects/add-project-comment";
import { handle } from "utils/http";

api.post(
  "/api/projects/:project/comments",
  handle(({ currentUser }) => async ({ params: { project: _id }, body }) => {
    // a Project the user may not view looks missing, whatever the comment
    const project = await loadProject(currentUser, _id, "view");

    const request = mapTo(body, ProjectComment);
    await validate(request);

    const { message } = request;
    return toPlain(await addProjectComment(currentUser, project, message));
  })
);
