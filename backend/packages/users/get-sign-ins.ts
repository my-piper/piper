import mongo from "app/mongo";
import { toInstance } from "core-kit/packages/transform";
import { User } from "models/user";

/**
 * The ways a user signs in: the password hash and the connected identities.
 * A missing user has neither.
 */
export async function getSignIns(_id: string): Promise<User> {
  return toInstance(
    (await mongo.users.findOne(
      { _id },
      { projection: { password: 1, identities: 1 } }
    )) ?? {},
    User
  );
}
