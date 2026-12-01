import mongo from "app/mongo";
import { NotFoundError } from "types/errors";
import { User } from "models/user";
import { toName } from "./name";

/** Sets the user's display name, trimmed and checked against the schema. */
export async function renameUser(_id: string, source: string): Promise<User> {
  const name = toName(source);

  const { matchedCount } = await mongo.users.updateOne(
    { _id },
    { $set: { name } }
  );
  if (matchedCount === 0) {
    throw new NotFoundError();
  }
  return new User({ _id, name });
}
