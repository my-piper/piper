import api from "app/api";
import { deleteProjectComment } from "packages/projects/delete-project-comment";
import { checkAdmin, handle } from "utils/http";

api.delete(
  "/api/projects/:project/comments/:_id",
  handle(({ currentUser }) => async ({ params: { project, _id } }) => {
    checkAdmin(currentUser);

    await deleteProjectComment(project, _id);
    return null;
  })
);
