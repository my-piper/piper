import api from "app/api";
import { deleteTestCase } from "packages/tests/test-cases";
import { handle } from "utils/http";

api.delete(
  "/api/projects/:project/test-cases/:_id",
  handle(({ currentUser }) => async ({ params: { project, _id } }) => {
    await deleteTestCase(currentUser, project, _id);
    return null;
  })
);
