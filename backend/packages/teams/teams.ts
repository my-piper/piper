import mongo from "app/mongo";
import { DataError } from "types/errors";
import { ConflictError } from "types/errors";
import { MongoServerError } from "mongodb";

/**
 * Compares Team names ignoring case; the unique index `name_unique`
 * (migrations/mongo) is built with the same collation.
 */
export const TEAM_NAME_COLLATION = { locale: "en", strength: 2 };

export const TEAM_NAME_MAX_LENGTH = 100;

export const TEAM_NAME_TAKEN = "A team with this name already exists";

/** A Team name as saved: without outer spaces, 1 to 100 characters long. */
export function cleanTeamName(name: unknown) {
  if (typeof name !== "string") {
    throw new DataError("Team name must be a string");
  }
  const trimmed = name.trim();
  const { length } = [...trimmed];
  if (length < 1 || length > TEAM_NAME_MAX_LENGTH) {
    throw new DataError(
      `Team name must have 1 to ${TEAM_NAME_MAX_LENGTH} characters`
    );
  }
  return trimmed;
}

/**
 * Member or viewer IDs without duplicates; every one must be an existing
 * user. `field` names the list in errors.
 */
export async function cleanTeamMembers(
  members: unknown,
  field: "members" | "viewers" = "members"
) {
  if (
    !Array.isArray(members) ||
    members.some((member) => typeof member !== "string")
  ) {
    throw new DataError(`Team ${field} must be a list of user IDs`);
  }
  const unique = [...new Set(members as string[])];
  if (unique.length === 0) {
    return unique;
  }

  const found = await mongo.users
    .find({ _id: { $in: unique } }, { projection: { _id: 1 } })
    .toArray();
  const known = new Set(found.map(({ _id }) => _id));
  const unknown = unique.filter((member) => !known.has(member));
  if (unknown.length > 0) {
    throw new DataError(`Unknown users: ${unknown.join(", ")}`);
  }
  return unique;
}

/** Refuses a user who would be both a member and a viewer of a Team. */
export function checkMembersAndViewers(members: string[], viewers: string[]) {
  const both = viewers.filter((viewer) => members.includes(viewer));
  if (both.length > 0) {
    throw new DataError(
      `Users can't be both members and viewers: ${both.join(", ")}`
    );
  }
}

/** Turns the unique name index's duplicate-key error into a ConflictError (409). */
export function teamNameConflict(e: unknown) {
  return e instanceof MongoServerError &&
    e.code === 11000 &&
    "name" in (e.keyPattern ?? {})
    ? new ConflictError(TEAM_NAME_TAKEN)
    : e;
}
