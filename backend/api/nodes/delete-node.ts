import api from "app/api";
import { deleteNode } from "packages/nodes/delete-node";
import { checkAdmin, handle } from "utils/http";

api.delete(
  "/api/nodes/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkAdmin(currentUser);
    await deleteNode(_id);
    return null;
  })
);
