import mongo from "app/mongo";
import { NotFoundError } from "types/errors";
import { User } from "models/user";

/** Deletes one of the current user's API Tokens; it stops working at once. */
export async function revokeApiToken(currentUser: User, _id: string) {
  const { deletedCount } = await mongo.apiTokens.deleteOne({
    _id,
    user: currentUser._id,
  });
  if (deletedCount <= 0) {
    throw new NotFoundError();
  }
}

/** Deletes every API Token of a user, for when the user is deleted. */
export async function revokeAllApiTokens(user: string) {
  await mongo.apiTokens.deleteMany({ user });
}
