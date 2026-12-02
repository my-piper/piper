import api from "app/api";
import { revokeApiToken } from "packages/api-tokens/revoke-api-token";
import { checkSession, handle } from "utils/http";

api.delete(
  "/api/me/api-tokens/:_id",
  handle((injector) => async ({ params: { _id } }) => {
    const currentUser = checkSession(injector);

    await revokeApiToken(currentUser, _id);
    return null;
  })
);
