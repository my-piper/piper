import mongo from "app/mongo";
import bcrypt from "bcrypt";
import { toPlain } from "core-kit/packages/transform";
import { User } from "models/user";

/** Stores only a hash of the user's new password. */
export async function changePassword(_id: string, password: string) {
  const user = new User({
    password: await bcrypt.hash(password, 10),
  });
  await mongo.users.updateOne({ _id }, { $set: toPlain(user) });
}
