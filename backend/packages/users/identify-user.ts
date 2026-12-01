import { Authorization } from "models/authorization";
import mongo from "app/mongo";
import { toModel, toPlain } from "utils/transform";
import { FatalError, NotFoundError } from "types/errors";
import { User } from "models/user";
import { ulid } from "ulid";
import { sid } from "utils/string";
import { getToken } from "./auth";
import { startingName } from "./name";
import { OAuthProvider } from "./types";

const MAX_ATTEMPTS = 5;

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
    const [username] = email.split("@");
    const ids = [username];
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      ids.push([username, sid(2)].join(""));
    }

    for (let i = 0; i < ids.length; i++) {
      const _id = ids[i];

      user = new User({
        _id,
        name: startingName(email),
        email,
        createdAt: now,
        provider,
        cursor: ulid(),
      });
      try {
        await mongo.users.insertOne(toPlain(user) as { _id: string });
        break;
      } catch (err) {
        if (err?.code === 11000 && i < ids.length - 1) {
          continue;
        }

        throw new FatalError("Can't create user");
      }
    }
  }

  return new Authorization({ token: getToken(user), user });
}
