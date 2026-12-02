import mongo from "app/mongo";
import { NotFoundError } from "types/errors";
import { revokeAllApiTokens } from "packages/api-tokens/revoke-api-token";

/** Deletes a user and their API Tokens and takes them out of every Team. */
export async function deleteUser(_id: string) {
  const { deletedCount } = await mongo.users.deleteOne({ _id });
  if (deletedCount <= 0) {
    throw new NotFoundError();
  }
  await mongo.teams.updateMany({ members: _id }, { $pull: { members: _id } });
  await revokeAllApiTokens(_id);
}
