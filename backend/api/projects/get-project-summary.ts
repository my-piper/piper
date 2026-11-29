import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { getProjectSummary } from "packages/projects/get-project-summary";
import { handle } from "utils/http";

api.get(
  "/api/projects/:_id/summary",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    return toPlain(await getProjectSummary(currentUser, _id));
  })
);
