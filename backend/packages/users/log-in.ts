import mongo from "app/mongo";
import bcrypt from "bcrypt";
import { DataError, NotFoundError } from "core-kit/types/errors";
import { User } from "models/user";
import { toModel } from "utils/models";

/**
 * The user with this login or email and password. An unknown user and a
 * wrong password get the same answer.
 */
export async function logIn(identity: string, password: string): Promise<User> {
  let user: User;
  try {
    user = toModel(
      await mongo.users.findOne(
        {
          $or: [{ _id: identity }, { email: identity }],
        },
        { projection: { email: 1, password: 1 } }
      ),
      User
    );
  } catch (e) {
    if (e instanceof NotFoundError) {
      throw new DataError("Email or password is incorrect");
    }
    throw e;
  }

  if (!user.password) {
    throw new DataError("You need to reset your password");
  }

  const matched = await bcrypt.compare(password, user.password);
  if (!matched) {
    throw new DataError("Email or password is incorrect");
  }

  const { _id, email } = user;
  return new User({ _id, email });
}
