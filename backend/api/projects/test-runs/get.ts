import api from "app/api";
import { toPlain } from "utils/transform";
import { getTestRun } from "packages/tests/test-runs";
import { handle } from "utils/http";

api.get(
  "/api/projects/:project/test-runs/:_id",
  handle(({ currentUser }) => async ({ params: { project, _id } }) => {
    return toPlain(await getTestRun(currentUser, project, _id));
  })
);
