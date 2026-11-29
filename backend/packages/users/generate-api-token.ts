import bcrypt from "bcrypt";
import { JWT_SECRET } from "consts/core";
import { USER_API_TOKEN_EXPIRED, USER_API_TOKEN_KEY } from "consts/redis";
import redis from "core-kit/packages/redis";
import { toPlain } from "core-kit/packages/transform";
import jwt from "jsonwebtoken";
import { User } from "models/user";

/** Issues a new API token for the user and keeps only its hash. */
export async function generateApiToken(_id: string): Promise<string> {
  const user = new User({ _id });
  const token = jwt.sign(toPlain(user), JWT_SECRET);

  await redis.setEx(
    USER_API_TOKEN_KEY(_id),
    USER_API_TOKEN_EXPIRED,
    await bcrypt.hash(token, 10)
  );
  return token;
}
