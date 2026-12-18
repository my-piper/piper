import mongo from "app/mongo";
import { Batch } from "models/batch";
import { User } from "models/user";
import { toModels } from "utils/models";
import { isAdmin } from "utils/roles";

/** How many Batches a page holds by default. */
export const PAGE_SIZE = 20;

// newest created first; Batches created at once in `_id` order
const NEWEST = { createdAt: -1, _id: -1 } as const;

/**
 * The Mongo filter of the Batches listed after `anchor`. The bound on
 * `createdAt` keeps it one scan of `created_desc` or `creator_created`
 * (migration 000039) from the anchor on.
 */
function batchesAfter({ _id, createdAt }: { _id: string; createdAt: Date }) {
  return {
    createdAt: { $lte: createdAt },
    $or: [{ createdAt: { $lt: createdAt } }, { _id: { $lt: _id } }],
  };
}

export type BatchesQuery = {
  /** The `_id` of the last Batch of the page before. */
  cursor?: string;
  /** The page size, PAGE_SIZE by default. */
  limit?: number;
};

/**
 * A page of the Batches, every one for admins, only their own for other
 * users, newest created first. A page shorter than its size is the last one
 * (ADR 0028); a cursor that names no Batch the user sees gives an empty page.
 */
export async function listBatches(
  currentUser: User,
  { cursor, limit = PAGE_SIZE }: BatchesQuery = {}
): Promise<Batch[]> {
  const visible = isAdmin(currentUser)
    ? {}
    : { "createdBy._id": currentUser._id };
  const anchor = cursor
    ? await mongo.batches.findOne<{ _id: string; createdAt: Date }>(
        { ...visible, _id: cursor },
        { projection: { createdAt: 1 } }
      )
    : null;
  // a cursor that names no Batch lists nothing, never the first page
  if (cursor && !anchor) {
    return [];
  }
  return toModels(
    await mongo.batches
      .find({
        ...visible,
        ...(anchor && batchesAfter(anchor)),
      })
      .sort(NEWEST)
      .limit(limit)
      .toArray(),
    Batch
  );
}
