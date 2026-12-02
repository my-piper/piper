import api from "app/api";
import { toPlain } from "utils/transform";
import { createApiToken } from "packages/api-tokens/create-api-token";
import { checkSession, handle } from "utils/http";

// The response is the only place the token itself is ever shown.
api.post(
  "/api/me/api-tokens",
  handle((injector) => async ({ body }) => {
    const currentUser = checkSession(injector);

    return toPlain(
      await createApiToken(currentUser, {
        name: body?.name,
        expiresAt: body?.expiresAt,
      })
    );
  })
);
