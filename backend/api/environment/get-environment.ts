import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import { GLOBAL_ENVIRONMENT_KEY } from "consts/redis";
import redis from "core-kit/packages/redis";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { Environment } from "models/environment";
import { showGlobalEnvironment } from "packages/environment/global-environment";
import { checkLogged, handle } from "utils/http";

/** Everyone signed in can read it; Secret values stay hidden. */
api.get(
  "/api/environment",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    const json = await redis.get(GLOBAL_ENVIRONMENT_KEY);
    if (json) {
      const stored = toInstance(JSON.parse(json), Environment);
      return toPlain(showGlobalEnvironment(stored));
    }

    return null;
  })
);
