import api from "app/api";
import { toInstance, validate } from "core-kit/packages/transform";
import { Environment } from "models/environment";
import { setGlobalEnvironment } from "packages/environment/set-global-environment";
import { checkAdmin, handle } from "utils/http";

api.put(
  "/api/environment",
  handle(({ currentUser }) => async ({ body }) => {
    checkAdmin(currentUser);

    const update = toInstance(body, Environment);
    await validate(update);

    await setGlobalEnvironment(update);
    return null;
  })
);
