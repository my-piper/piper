import mongo from "app/mongo";
import { NotFoundError } from "core-kit/types/errors";

/** Deletes a user and takes them out of every Team. */
export async function deleteUser(_id: string) {
  const { deletedCount } = await mongo.users.deleteOne({ _id });
  if (deletedCount <= 0) {
    throw new NotFoundError();
  }
  await mongo.teams.updateMany({ members: _id }, { $pull: { members: _id } });
}
