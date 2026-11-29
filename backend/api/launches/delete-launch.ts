import api from "app/api";
import { deleteLaunch } from "packages/launches/delete-launch";
import { handle } from "utils/http";

api.delete(
  "/api/launches/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    await deleteLaunch(currentUser, _id);
    return null;
  })
);
