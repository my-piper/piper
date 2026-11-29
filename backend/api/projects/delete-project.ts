import api from "app/api";
import { deleteProject } from "packages/projects/delete-project";
import { handle } from "utils/http";

api.delete(
  "/api/projects/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    await deleteProject(currentUser, _id);
    return null;
  })
);
