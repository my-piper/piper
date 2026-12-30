import api from "app/api";
import { toPlain } from "utils/transform";
import { stopTestRun } from "packages/tests/test-runs";
import { handle } from "utils/http";

api.post(
  "/api/projects/:project/test-runs/:_id/stop",
  handle(({ currentUser }) => async ({ params: { project, _id } }) => {
    return toPlain(await stopTestRun(currentUser, project, _id));
  })
);
