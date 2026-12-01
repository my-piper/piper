import bcrypt from "bcrypt";
import { JWT_SECRET } from "consts/core";
import { USER_API_TOKEN_EXPIRED, USER_API_TOKEN_KEY } from "consts/redis";
import mongo from "app/mongo";
import redis from "app/redis";
import { toPlain } from "utils/transform";
import jwt from "jsonwebtoken";
import { User } from "models/user";

/**
 * Issues a new API token for the user and keeps only its hash. It replaces
 * the user's previous token, also one issued before user IDs became opaque,
 * whose hash is kept under the old login (`legacyId`).
 */
export async function generateApiToken(_id: string): Promise<string> {
  const stored = await mongo.users.findOne<{ legacyId?: string }>(
    { _id },
    { projection: { legacyId: 1 } }
  );
  if (stored?.legacyId) {
    await redis.del(USER_API_TOKEN_KEY(stored.legacyId));
  }

  const user = new User({ _id });
  const token = jwt.sign(toPlain(user), JWT_SECRET);

  await redis.setEx(
    USER_API_TOKEN_KEY(_id),
    USER_API_TOKEN_EXPIRED,
    await bcrypt.hash(token, 10)
  );
  return token;
}
