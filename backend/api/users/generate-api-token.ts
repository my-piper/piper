import api from "app/api";
import bcrypt from "bcrypt";
import { JWT_SECRET } from "consts/core";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import { USER_API_TOKEN_EXPIRED, USER_API_TOKEN_KEY } from "consts/redis";
import redis from "core-kit/packages/redis";
import { toPlain } from "core-kit/packages/transform";
import jwt from "jsonwebtoken";
import { User } from "models/user";
import { checkLogged, handle } from "utils/http";
import { Authorization } from "./models/authorization";

api.post(
  "/api/me/api-token/generate",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    const { _id } = currentUser;

    const user = new User({ _id });
    const token = jwt.sign(toPlain(user), JWT_SECRET);

    await redis.setEx(
      USER_API_TOKEN_KEY(_id),
      USER_API_TOKEN_EXPIRED,
      await bcrypt.hash(token, 10)
    );
    return new Authorization({ token });
  })
);
