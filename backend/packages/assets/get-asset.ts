import mongo from "app/mongo";
import { toInstance } from "core-kit/packages/transform";
import { Asset } from "models/asset";

/** An Asset, or null when there is no such Asset. */
export async function getAsset(_id: string): Promise<Asset | null> {
  const found = await mongo.assets.findOne({ _id });
  return found ? toInstance(found, Asset) : null;
}
