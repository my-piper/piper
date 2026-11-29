import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { NotFoundError } from "core-kit/types/errors";
import { checkLogged, handle, isAdmin } from "utils/http";

api.delete(
  "/api/assets/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);

    // only its creator and admins may delete an asset; to anyone else it
    // looks missing
    const { deletedCount } = await mongo.assets.deleteOne({
      _id,
      ...(isAdmin(currentUser) ? {} : { "createdBy._id": currentUser._id }),
    });
    if (deletedCount <= 0) {
      throw new NotFoundError();
    }

    return null;
  })
);
