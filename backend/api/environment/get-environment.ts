import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { getGlobalEnvironment } from "packages/environment/get-global-environment";
import { checkLogged, handle } from "utils/http";

/** Everyone signed in can read it; Secret values stay hidden. */
api.get(
  "/api/environment",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    const environment = await getGlobalEnvironment();
    return environment ? toPlain(environment) : null;
  })
);
