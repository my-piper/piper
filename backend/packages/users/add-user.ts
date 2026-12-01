import ajv from "app/ajv";
import mongo from "app/mongo";
import bcrypt from "bcrypt";
import { toInstance, toPlain } from "utils/transform";
import { DataError } from "types/errors";
import assign from "lodash/assign";
import omit from "lodash/omit";
import { User } from "models/user";
import SCHEMAS from "schemas/compiled.json" with { type: "json" };
import { ulid } from "ulid";
import { startingName } from "./name";
import { newUserIds } from "./new-user";

/**
 * Adds a user as an admin does, with a new opaque `_id` (one in `data` is
 * ignored) and their email's local part as the name when none is given.
 */
export async function add(data: Partial<User>): Promise<User> {
  const { _id, prefix } = newUserIds();
  const user = toInstance({ ...omit(data, ["prefix", "legacyId"]), _id }, User);
  const validate = ajv.compile(SCHEMAS.user);
  if (!validate(user)) {
    const { errors } = validate;
    throw new DataError(
      "User schema invalid",
      errors.map((e) => `${e.propertyName || e.instancePath}: ${e.message}`)
    );
  }

  const { password } = user;
  if (password) {
    assign(user, { password: await bcrypt.hash(password, 10) });
  }

  assign(user, {
    prefix,
    name: user.name ?? startingName(user.email ?? ""),
    createdAt: new Date(),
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

  return user;
}
