import api from "app/api";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { ProjectCommentsFilter } from "models/project";
import { listProjectComments } from "packages/projects/list-project-comments";
import { handle } from "utils/http";

api.get(
  "/api/projects/:project/comments",
  handle(({ currentUser }) => async ({ params: { project }, query }) => {
    // the filter has no constraints, so it is read before the access check
    const filter = toInstance(query, ProjectCommentsFilter);
    await validate(filter);

    const { cursor } = filter;
    return toPlain(await listProjectComments(currentUser, project, cursor));
  })
);
