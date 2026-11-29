import api from "app/api";
import { getLaunch } from "packages/launches/get-launch";
import { handle } from "utils/http";

api.get(
  "/api/launches/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    return await getLaunch(currentUser, _id);
  })
);
