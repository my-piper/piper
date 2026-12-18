import mongo from "app/mongo";
import { Asset } from "models/asset";
import { User, UserRole } from "models/user";
import { toModels } from "utils/models";
import { checkRoles } from "utils/roles";

const PAGE_SIZE = 30;

export type AssetsQuery = {
  folder?: string;
  type?: string;
  project?: string;
  /** Assets before this cursor, newest first. */
  cursor?: string;
  /** The page size, PAGE_SIZE by default. */
  limit?: number;
};

/**
 * A page of the user's Assets, newest first; admins see every Asset. A page
 * shorter than its size is the last one (ADR 0028).
 */
export async function listAssets(
  currentUser: User,
  { folder, type, project, cursor, limit = PAGE_SIZE }: AssetsQuery
): Promise<Asset[]> {
  const assets = await mongo.assets
    .find({
      ...(checkRoles(currentUser, UserRole.admin)
        ? {}
        : { "createdBy._id": currentUser._id }),
      ...(type ? { type } : {}),
      ...(project ? { project } : {}),
      ...(folder ? { folder } : {}),
      ...(cursor ? { cursor: { $lt: cursor } } : {}),
    })
    // the key the list pages by, so a page starts where the last one ended
    .sort({ cursor: -1 })
    .limit(limit)
    .toArray();
  return toModels(assets, Asset);
}
