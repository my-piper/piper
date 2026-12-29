import mongo from "app/mongo";
import { JWT_SECRET } from "consts/core";
import { authenticateApiToken } from "packages/api-tokens/authenticate-api-token";
import { toInstance } from "utils/transform";
import { NotFoundError } from "types/errors";
import jwt from "jsonwebtoken";
import { User } from "models/user";

const USER_PROJECTION = {
  _id: 1,
  name: 1,
  prefix: 1,
  email: 1,
  roles: 1,
  createdAt: 1,
};

export type Credentials = {
  userToken?: string;
  apiToken?: string;
};

export type TokenKind = keyof Credentials;

// Thrown when a token is present but does not identify a user, so callers can
// tell which credential was wrong.
export class WrongTokenError extends Error {
  constructor(
    readonly kind: TokenKind,
    cause: unknown
  ) {
    super(kind === "apiToken" ? "Wrong API token" : "Wrong user token", {
      cause,
    });
  }
}

// The user behind a user token or an API token; undefined when neither is
// given. The API token wins when both are given, like it does over HTTP.
export async function resolveUser({
  userToken,
  apiToken,
}: Credentials): Promise<User | undefined> {
  let user: User | undefined;
  if (userToken) {
    user = await fromUserToken(userToken);
  }
  if (apiToken) {
    user = await fromApiToken(apiToken);
  }
  return user;
}

async function fromUserToken(token: string): Promise<User> {
  try {
    return await findUser(userId(token));
  } catch (err) {
    throw new WrongTokenError("userToken", err);
  }
}

async function fromApiToken(token: string): Promise<User> {
  try {
    return await findUser(await authenticateApiToken(token));
  } catch (err) {
    throw new WrongTokenError("apiToken", err);
  }
}

/** The user id a session token carries. Every session must have an expiry. */
function userId(token: string): string {
  const decoded = jwt.verify(token, JWT_SECRET);
  // `verify` checks an expiry only when the token has one
  if (typeof decoded === "string" || decoded.exp === undefined) {
    throw new Error("The token has no expiry");
  }
  return toInstance(decoded, User)._id;
}

/** The user a token names. */
async function findUser(_id: string): Promise<User> {
  const user = await mongo.users.findOne(
    { _id },
    { projection: USER_PROJECTION }
  );
  if (!user) {
    throw new NotFoundError();
  }
  return toInstance(user, User);
}
