import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { checkAdmin, handle } from "utils/http";

api.get(
  "/api/node-packages/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkAdmin(currentUser);
    return await mongo.nodePackages.findOne({ _id });
  })
);
