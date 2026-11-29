import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { checkNodeUpdates } from "packages/projects/check-node-updates";
import { handle } from "utils/http";

api.get(
  "/api/projects/:_id/check-node-updates",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    return toPlain(await checkNodeUpdates(currentUser, _id));
  })
);
