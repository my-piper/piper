import mongo from "app/mongo";
import axios from "axios";
import bcrypt from "bcrypt";
import { CONFIRMATION_CODE_KEY } from "consts/redis";
import redis from "app/redis";
import { toPlain } from "utils/transform";
import { DataError } from "types/errors";
import { User } from "models/user";
import { ulid } from "ulid";
import { toName } from "./name";
import { newUserIds } from "./new-user";

/**
 * Creates a user (`name`, `email` and `password`, with a new opaque `_id`) whose email got the
 * confirmation `code` that `sendConfirmationCode` sent, unless an external
 * verifier does not report the address as valid.
 */
export async function signUp(
  { name, email, password }: User,
  code: string
): Promise<User> {
  const displayName = toName(name);

  const expected = await redis.get(CONFIRMATION_CODE_KEY(email));
  if (!expected || code !== expected) {
    throw new DataError("Wrong confirmation code");
  }

  if (email.indexOf("+") !== -1) {
    throw new DataError("Try another email");
  }

  const {
    data: { status },
  } = await axios({
    method: "get",
    url: "https://rapid-email-verifier.fly.dev/api/validate",
    params: {
      email,
    },
  });
  if (status !== "VALID") {
    throw new DataError("Try another email");
  }

  const now = new Date();
  const { _id, prefix } = newUserIds();
  const user = new User({
    _id,
    prefix,
    name: displayName,
    email,
    password: await bcrypt.hash(password, 10),
    createdAt: now,
    cursor: ulid(),
  });

  try {
    await mongo.users.insertOne(toPlain(user) as { _id: string });
  } catch (err) {
    if (err?.code === 11000) {
      throw new DataError("User exists");
    }

    throw err;
  }

  return new User({ _id, prefix, name: displayName, email });
}
