import mongo from "app/mongo";
import { toInstance } from "core-kit/packages/transform";
import { IdentityProvider, User } from "models/user";
import { getAuthSettings } from "packages/settings/auth-settings";

/**
 * The ways a user signs in: the password hash and the connected identities.
 * A missing user has neither. An OIDC identity of another issuer no longer
 * signs in (ADR 0014) and is left out, so the profile offers to connect
 * again, which replaces it.
 */
export async function getSignIns(_id: string): Promise<User> {
  const user = toInstance(
    (await mongo.users.findOne(
      { _id },
      { projection: { password: 1, identities: 1 } }
    )) ?? {},
    User
  );
  if (user.identities) {
    const { sso } = await getAuthSettings();
    user.identities = user.identities.filter(
      ({ provider, issuer }) =>
        provider !== IdentityProvider.oidc || issuer === sso.issuer
    );
  }
  return user;
}
