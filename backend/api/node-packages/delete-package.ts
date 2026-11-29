import api from "app/api";
import { deleteNodePackage } from "packages/node-packages/delete-node-package";
import { checkAdmin, handle } from "utils/http";

api.delete(
  "/api/node-packages/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkAdmin(currentUser);

    await deleteNodePackage(_id);
    return null;
  })
);
