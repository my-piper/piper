import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { IdentityProvider, User } from "models/user";
import { getAuthSettings } from "packages/settings/auth-settings";
import { checkLogged, handle } from "utils/http";
import { Me } from "./models/me";

api.get(
  "/api/me",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    const { password, identities } = toInstance(
      (await mongo.users.findOne(
        { _id: currentUser._id },
        { projection: { password: 1, identities: 1 } }
      )) ?? {},
      User
    );
    // An identity of another issuer no longer signs in (ADR 0014): it is
    // left out, so the profile offers to connect again, which replaces it.
    const { sso } = await getAuthSettings();
    const current = identities?.filter(
      ({ provider, issuer }) =>
        provider !== IdentityProvider.oidc || issuer === sso.issuer
    );
    return toPlain(
      new Me({
        _id: currentUser._id,
        email: currentUser.email,
        roles: currentUser.roles,
        createdAt: currentUser.createdAt,
        identities: current,
        hasPassword: !!password,
      })
    );
  })
);
