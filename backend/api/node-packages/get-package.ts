import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { getNodePackage } from "packages/node-packages/get-node-package";
import { checkAdmin, handle } from "utils/http";

api.get(
  "/api/node-packages/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkAdmin(currentUser);
    const nodePackage = await getNodePackage(_id);
    return nodePackage ? toPlain(nodePackage) : null;
  })
);
