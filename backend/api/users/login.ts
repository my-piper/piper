import api from "app/api";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { getToken } from "packages/users/auth";
import { logIn } from "packages/users/log-in";
import { handle } from "utils/http";
import { Authorization } from "./models/authorization";
import { UserCredentials } from "./models/user-credentials";

api.post(
  "/api/login",
  handle(() => async ({ body }) => {
    const request = toInstance(body as object, UserCredentials);
    await validate(request);

    const { identity, password } = request;
    const user = await logIn(identity, password);
    return toPlain(new Authorization({ token: getToken(user), user }));
  })
);
