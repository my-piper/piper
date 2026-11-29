import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { getNode } from "packages/nodes/get-node";
import { handle } from "utils/http";

api.get(
  "/api/nodes/:_id",
  handle(() => async ({ params: { _id } }) => {
    return toPlain(await getNode(_id));
  })
);
