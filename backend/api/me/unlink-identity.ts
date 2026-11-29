import api from "app/api";
import { unlinkIdentity } from "packages/users/unlink-identity";
import { checkLogged, handle } from "utils/http";

api.delete(
  "/api/me/identities/:provider",
  handle(({ currentUser }) => async ({ params: { provider } }) => {
    checkLogged(currentUser);

    await unlinkIdentity(currentUser, provider);
    return null;
  })
);
