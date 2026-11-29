import api from "app/api";
import { generateApiToken } from "packages/users/generate-api-token";
import { checkLogged, handle } from "utils/http";
import { Authorization } from "./models/authorization";

api.post(
  "/api/me/api-token/generate",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    const token = await generateApiToken(currentUser._id);
    return new Authorization({ token });
  })
);
