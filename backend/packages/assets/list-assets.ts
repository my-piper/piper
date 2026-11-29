import mongo from "app/mongo";
import { Asset } from "models/asset";
import { User, UserRole } from "models/user";
import { toModels } from "utils/models";
import { checkRoles } from "utils/roles";

export type AssetsQuery = {
  folder?: string;
  type?: string;
  project?: string;
  /** Assets before this cursor. */
  cursor?: string;
};

/** A page of the user's Assets, newest first; admins see every Asset. */
export async function listAssets(
  currentUser: User,
  { folder, type, project, cursor }: AssetsQuery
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
    .sort({ createdAt: -1 })
    .limit(30)
    .toArray();
  return toModels(assets, Asset);
}
