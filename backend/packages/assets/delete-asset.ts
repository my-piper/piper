import mongo from "app/mongo";
import { NotFoundError } from "core-kit/types/errors";
import { User } from "models/user";
import { isAdmin } from "utils/roles";

/**
 * Deletes an Asset. Only its creator and admins may delete it; to anyone else
 * it looks missing.
 */
export async function deleteAsset(currentUser: User, _id: string) {
  const { deletedCount } = await mongo.assets.deleteOne({
    _id,
    ...(isAdmin(currentUser) ? {} : { "createdBy._id": currentUser._id }),
  });
  if (deletedCount <= 0) {
    throw new NotFoundError();
  }
}
