import api from "app/api";
import { IdentityProvider } from "models/user";
import { checkPasswordAuth } from "packages/settings/check-auth";
import { unlinkIdentity } from "packages/users/unlink-identity";
import { checkLogged, handle } from "utils/http";

api.delete(
  "/api/me/identities/:provider",
  handle(({ currentUser }) => async ({ params: { provider } }) => {
    checkLogged(currentUser);
    if (provider === IdentityProvider.oidc) {
      // SSO would become the only way in, and password sign-in is off.
      await checkPasswordAuth();
    }

    await unlinkIdentity(currentUser, provider);
    return null;
  })
);
