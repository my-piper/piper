import api from "app/api";
import { OIDC_COOKIE_OPTIONS, OIDC_LINK_COOKIE } from "consts/oidc";
import { startIdentityLink } from "packages/users/start-identity-link";
import { checkLogged, handle } from "utils/http";

// The browser then opens `/oauth/oidc?link`: the oauth process has no user
// token, so the ticket, kept in an HttpOnly cookie of this browser, tells it
// which user to connect.
api.post(
  "/api/me/identities/oidc/link",
  handle(({ currentUser }) => async (req, res) => {
    checkLogged(currentUser);

    const { ticket, expiresIn } = await startIdentityLink(currentUser);
    res.cookie(OIDC_LINK_COOKIE, ticket, {
      ...OIDC_COOKIE_OPTIONS,
      maxAge: expiresIn * 1000,
    });
    return null;
  })
);
