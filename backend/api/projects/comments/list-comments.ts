import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { ProjectCommentsFilter } from "models/project";
import { listProjectComments } from "packages/projects/list-project-comments";
import { handle } from "utils/http";

api.get(
  "/api/projects/:project/comments",
  handle(({ currentUser }) => async ({ params: { project }, query }) => {
    const filter = toInstance(query, ProjectCommentsFilter);
    await validate(filter);

    const { cursor, limit } = filter;
    return toPlain(
      await listProjectComments(currentUser, project, { cursor, limit })
    );
  })
);
