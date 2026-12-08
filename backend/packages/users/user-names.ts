import mongo from "app/mongo";
import { User } from "models/user";

type UserRef = { _id?: string; name?: string } | null | undefined;
type Authored = {
  createdBy?: UserRef;
  updatedBy?: UserRef;
  launchedBy?: UserRef;
  draftedBy?: UserRef;
  deployedBy?: UserRef;
  currentBy?: UserRef;
};

const FIELDS = [
  "createdBy",
  "updatedBy",
  "launchedBy",
  "draftedBy",
  "deployedBy",
  "currentBy",
] as const;

/**
 * Puts each author's current display name on `createdBy`, `updatedBy`,
 * `launchedBy`, `draftedBy`, `deployedBy` and `currentBy` for display, with one lookup for
 * all items. Records store only the user's `_id`, so a rename shows
 * everywhere at once; no other user field is added. A user that no longer exists keeps only the `_id`.
 */
export async function withUserNames<T extends Authored>(
  items: T[]
): Promise<T[]> {
  const ids = [
    ...new Set(
      items
        .flatMap((item) => FIELDS.map((field) => item[field]?._id))
        .filter((id): id is string => !!id)
    ),
  ];
  if (ids.length === 0) {
    return items;
  }

  const names = new Map<string, string>();
  const users = await mongo.users
    .find<{
      _id: string;
      name?: string;
    }>({ _id: { $in: ids } }, { projection: { _id: 1, name: 1 } })
    .toArray();
  for (const { _id, name } of users) {
    if (name) {
      names.set(_id, name);
    }
  }

  for (const item of items) {
    for (const field of FIELDS) {
      const _id = item[field]?._id;
      if (_id) {
        item[field] = new User({ _id, name: names.get(_id) });
      }
    }
  }
  return items;
}
