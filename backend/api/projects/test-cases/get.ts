import api from "app/api";
import { toPlain } from "utils/transform";
import { getTestCase } from "packages/tests/test-cases";
import { handle } from "utils/http";

api.get(
  "/api/projects/:project/test-cases/:_id",
  handle(({ currentUser }) => async ({ params: { project, _id } }) => {
    return toPlain(await getTestCase(currentUser, project, _id));
  })
);
