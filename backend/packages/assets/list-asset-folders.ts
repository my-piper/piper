import mongo from "app/mongo";
import { User, UserRole } from "models/user";
import { checkRoles } from "utils/roles";

export type AssetFoldersQuery = { type?: string; project?: string };

/** The sorted folder names of the user's Assets; admins see every folder. */
export async function listAssetFolders(
  currentUser: User,
  { type, project }: AssetFoldersQuery
): Promise<string[]> {
  const [aggregated] = await mongo.assets
    .aggregate<{ folders: string[] }>([
      {
        $match: {
          ...(checkRoles(currentUser, UserRole.admin)
            ? {}
            : { "createdBy._id": currentUser._id }),
          folder: { $ne: null },
          ...(type ? { type } : {}),
          ...(project ? { "project._id": project } : {}),
        },
      },
      {
        $group: {
          _id: "$folder",
        },
      },
      {
        $sort: {
          _id: 1,
        },
      },
      {
        $group: {
          _id: null,
          folders: { $push: "$_id" },
        },
      },
      {
        $project: {
          _id: 0,
          folders: 1,
        },
      },
    ])
    .toArray();

  return aggregated?.folders || [];
}
