import { Authorization } from "models/authorization";
import mongo from "app/mongo";
import { toModel, toPlain } from "utils/transform";
import { FatalError, NotFoundError } from "types/errors";
import { User } from "models/user";
import { ulid } from "ulid";
import { getToken } from "./auth";
import { startingName } from "./name";
import { newUserIds } from "./new-user";
import { OAuthProvider } from "./types";

export async function identify(
  email: string,
  provider: OAuthProvider
): Promise<Authorization> {
  const now = new Date();

  let user: User;
  try {
    user = toModel(
      await mongo.users.findOne(
        {
          email,
        },
        { projection: { _id: 1, email: 1 } }
      ),
      User
    );
  } catch (e) {
    if (!(e instanceof NotFoundError)) {
      throw e;
    }
  }

  if (!user) {
    user = new User({
      ...newUserIds(),
      name: startingName(email),
      email,
      createdAt: now,
      provider,
      cursor: ulid(),
    });
    try {
      await mongo.users.insertOne(toPlain(user) as { _id: string });
    } catch {
      throw new FatalError("Can't create user");
    }
  }

  return new Authorization({ token: getToken(user), user });
}
