import mongo from "app/mongo";
import { NotFoundError } from "types/errors";
import { revokeAllApiTokens } from "packages/api-tokens/revoke-api-token";

/** Deletes a user and their API Tokens and takes them out of every Team. */
export async function deleteUser(_id: string) {
  const { deletedCount } = await mongo.users.deleteOne({ _id });
  if (deletedCount <= 0) {
    throw new NotFoundError();
  }
  await mongo.teams.updateMany(
    { $or: [{ members: _id }, { viewers: _id }] },
    { $pull: { members: _id, viewers: _id } }
  );
  await revokeAllApiTokens(_id);
}
