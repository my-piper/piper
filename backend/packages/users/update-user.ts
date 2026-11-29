import mongo from "app/mongo";
import bcrypt from "bcrypt";
import { toPlain } from "core-kit/packages/transform";
import assign from "lodash/assign";
import { User } from "models/user";

/**
 * Sets the given fields of a user, already checked against the user schema;
 * a password is stored as a hash. Returns the fields as set.
 */
export async function updateUser(_id: string, request: User): Promise<User> {
  const update = new User(request);

  const { password } = update;
  if (password) {
    assign(update, { password: await bcrypt.hash(password, 10) });
  }

  await mongo.users.updateOne({ _id }, { $set: toPlain(update) });
  return update;
}
