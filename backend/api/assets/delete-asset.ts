import api from "app/api";
import { deleteAsset } from "packages/assets/delete-asset";
import { checkLogged, handle } from "utils/http";

api.delete(
  "/api/assets/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);

    await deleteAsset(currentUser, _id);
    return null;
  })
);
