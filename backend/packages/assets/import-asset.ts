import mongo from "app/mongo";
import * as storage from "app/storage";
import { Asset } from "models/asset";
import { User } from "models/user";
import { ulid } from "ulid";
import { getMetadata } from "utils/metadata";
import { sid } from "utils/string";
import { download } from "utils/web";

/** Downloads a file and stores it as an Asset of the user. */
export async function importAsset(
  currentUser: User,
  url: string
): Promise<Asset> {
  const { mimeType, data: buffer } = await download(url);

  const { type, format, width, height, data } = await getMetadata(
    mimeType,
    buffer
  );

  const _id = sid();
  const fileName = [_id, format].join(".");

  const now = new Date();
  const asset = new Asset({
    _id,
    createdAt: now,
    createdBy: (() => {
      const { _id } = currentUser;
      return new User({ _id });
    })(),
    type,
    format,
    width,
    height,
    url: await storage.asset(data, fileName),
    cursor: ulid(),
  });
  await mongo.assets.insertOne(asset as { _id: string });
  return asset;
}
