import mongo from "app/mongo";
import { toInstance } from "core-kit/packages/transform";
import { User } from "models/user";

/** A user's public fields, or null when there is no such user. */
export async function getUser(_id: string): Promise<User | null> {
  const found = await mongo.users.findOne(
    { _id },
    {
      projection: {
        _id: 1,
        name: 1,
        email: 1,
        roles: 1,
      },
    }
  );
  return found ? toInstance(found, User) : null;
}
