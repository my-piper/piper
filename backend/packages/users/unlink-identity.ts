import mongo from "app/mongo";
import { DataError, NotFoundError } from "core-kit/types/errors";
import { IdentityProvider, User } from "models/user";
import { getSignIns } from "./get-sign-ins";

/**
 * Disconnects an identity provider from the user, unless it is their only
 * way to sign in.
 */
export async function unlinkIdentity(currentUser: User, provider: string) {
  const { _id } = currentUser;
  const { password, identities = [] } = await getSignIns(_id);
  if (!identities.some((identity) => identity.provider === provider)) {
    throw new NotFoundError("No such connected account");
  }

  const remaining = identities.filter(
    (identity) => identity.provider !== provider
  );
  if (!password && !remaining.length) {
    throw new DataError(
      "Set a password before disconnecting your only way to sign in"
    );
  }

  await mongo.users.updateOne({ _id }, {
    $pull: { identities: { provider: provider as IdentityProvider } },
  } as object);
}
