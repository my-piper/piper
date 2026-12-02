import api from "app/api";
import { toPlain } from "utils/transform";
import { createApiToken } from "packages/api-tokens/create-api-token";
import { checkLogged, handle } from "utils/http";

// The response is the only place the token itself is ever shown.
api.post(
  "/api/me/api-tokens",
  handle(({ currentUser }) => async ({ body }) => {
    checkLogged(currentUser);

    return toPlain(
      await createApiToken(currentUser, {
        name: body?.name,
        expiresAt: body?.expiresAt,
      })
    );
  })
);
