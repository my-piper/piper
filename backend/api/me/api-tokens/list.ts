import api from "app/api";
import { toPlain } from "utils/transform";
import { listApiTokens } from "packages/api-tokens/list-api-tokens";
import { checkSession, handle } from "utils/http";

// The caller's API Tokens that have not expired; never their secrets.
api.get(
  "/api/me/api-tokens",
  handle((injector) => async () => {
    const currentUser = checkSession(injector);

    return toPlain(await listApiTokens(currentUser));
  })
);
