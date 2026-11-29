import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import { GLOBAL_ENVIRONMENT_KEY } from "consts/redis";
import redis from "core-kit/packages/redis";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { Environment } from "models/environment";
import { applyGlobalUpdate } from "packages/environment/global-environment";
import { checkAdmin, handle } from "utils/http";

api.put(
  "/api/environment",
  handle(({ currentUser }) => async ({ body }) => {
    checkAdmin(currentUser);

    const update = toInstance(body, Environment);
    await validate(update);

    const json = await redis.get(GLOBAL_ENVIRONMENT_KEY);
    const environment = applyGlobalUpdate(
      json ? toInstance(JSON.parse(json), Environment) : undefined,
      update
    );

    await redis.set(
      GLOBAL_ENVIRONMENT_KEY,
      JSON.stringify(toPlain(environment))
    );

    return null;
  })
);
