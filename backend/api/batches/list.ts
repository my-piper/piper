import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { checkLogged, handle, isAdmin } from "utils/http";

api.get(
  "/api/batches",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    // admins see every batch, others only their own
    return await mongo.batches
      .find(isAdmin(currentUser) ? {} : { "createdBy._id": currentUser._id })
      .toArray();
  })
);
