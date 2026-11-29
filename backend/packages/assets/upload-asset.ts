import mongo from "app/mongo";
import * as storage from "app/storage";
import { mapTo } from "core-kit/packages/transform";
import { Asset } from "models/asset";
import { User } from "models/user";
import { ulid } from "ulid";
import { getMetadata } from "utils/metadata";
import { sid } from "utils/string";
import { isAdmin } from "utils/roles";

export type AssetUpload = {
  buffer: Buffer;
  mimeType: string;
  /** The uploaded file's name; only admins keep it in storage. */
  originalName?: string;
  project?: string;
  folder?: string;
};

/** Stores an uploaded file as an Asset of the user. */
export async function uploadAsset(
  currentUser: User,
  { buffer, mimeType, originalName, project, folder }: AssetUpload
): Promise<Asset> {
  const { type, format, width, height, data } = await getMetadata(
    mimeType,
    buffer
  );

  const _id = sid();
  const fileName = [
    ...(folder ? [folder] : []),
    isAdmin(currentUser)
      ? originalName || [_id, format].join(".")
      : [_id, format].join("."),
  ].join("_");

  const now = new Date();
  const asset = mapTo(
    {
      _id,
      createdAt: now,
      createdBy: (() => {
        const { _id } = currentUser;
        return new User({ _id });
      })(),
      type,
      project,
      folder,
      format,
      width,
      height,
      url: await storage.asset(data, fileName),
      cursor: ulid(),
    },
    Asset
  );
  await mongo.assets.insertOne(asset as { _id: string });
  return asset;
}
