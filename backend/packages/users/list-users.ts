import mongo from "app/mongo";
import escapeRegExp from "lodash/escapeRegExp";
import { User } from "models/user";
import { toModels } from "utils/models";

const PAGE_SIZE = 30;

export type UsersQuery = {
  /** Part of the email, in any case. */
  search?: string;
  /** Users before this cursor, newest first. */
  cursor?: string;
  /** The page size, PAGE_SIZE by default. */
  limit?: number;
  /** Just these users, without paging. */
  ids?: string[];
};

/**
 * A page of users without password hashes, newest first. A page shorter than
 * its size is the last one (ADR 0028).
 */
export async function listUsers({
  search,
  cursor,
  limit = PAGE_SIZE,
  ids,
}: UsersQuery): Promise<User[]> {
  const found = mongo.users
    .find(
      {
        ...(search
          ? {
              email: { $regex: new RegExp(escapeRegExp(search), "i") },
            }
          : {}),
        ...(ids ? { _id: { $in: ids } } : {}),
        // the asked users are one answer, so the cursor doesn't page them
        ...(cursor && !ids ? { cursor: { $lt: cursor } } : {}),
      },
      {
        projection: {
          createdAt: 1,
          name: 1,
          email: 1,
          provider: 1,
          roles: 1,
          cursor: 1,
        },
      }
    )
    .sort({ cursor: -1 });

  return toModels(await (ids ? found : found.limit(limit)).toArray(), User);
}
