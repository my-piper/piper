import api from "app/api";
import { revokeApiToken } from "packages/api-tokens/revoke-api-token";
import { checkLogged, handle } from "utils/http";

api.delete(
  "/api/me/api-tokens/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);

    await revokeApiToken(currentUser, _id);
    return null;
  })
);
