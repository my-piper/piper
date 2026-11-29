import api from "app/api";
import { removeGlobalVariable } from "packages/environment/remove-global-variable";
import { checkAdmin, handle } from "utils/http";

api.delete(
  "/api/environment/:key",
  handle(({ currentUser }) => async ({ params: { key } }) => {
    checkAdmin(currentUser);

    await removeGlobalVariable(key);
    return null;
  })
);
