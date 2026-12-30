import mongo from "app/mongo";
import * as storage from "app/storage";
import { Asset } from "models/asset";
import { User } from "models/user";
import { DataError } from "types/errors";
import { PrimitiveMap } from "types/primitive";
import { ulid } from "ulid";
import { getFileInfo } from "utils/files";
import { createLogger } from "utils/logger";
import { sid } from "utils/string";
import { mapTo } from "utils/transform";

const logger = createLogger("test-cases");

/**
 * Stores a file as an Asset of the Project, byte for byte: what a Test Run
 * sends is what the Launch was given, whatever its format.
 */
async function keepAsAsset(
  currentUser: User,
  project: string,
  buffer: Buffer
): Promise<string> {
  // every file Piper stores has a type it can tell (`s3.upload`)
  const { ext, mime } = await getFileInfo(buffer).catch(() => {
    throw new DataError("A file of an unknown type can't be kept as an asset");
  });
  const _id = sid();
  const asset = mapTo(
    {
      _id,
      createdAt: new Date(),
      createdBy: new User({ _id: currentUser._id }),
      // as `uploadAsset` names them: the Asset pickers filter by it
      type: mime === "application/zip" ? "archive" : mime.split("/")[0],
      project,
      format: ext,
      url: await storage.asset(buffer, [_id, ext].join(".")),
      cursor: ulid(),
    },
    Asset
  );
  await mongo.assets.insertOne(asset as { _id: string });
  return asset.url;
}

// json text may write `/` as `\/`: the same URL, which a plain search misses
const unescaped = (text: string) => text.replaceAll("\\/", "/");
const escaped = (url: string) => url.replaceAll("/", "\\/");

/** Whether any input names a file that expires with its Launch. */
export function hasLaunchFiles(inputs: PrimitiveMap): boolean {
  return [...inputs.values()].some(
    (value) =>
      typeof value === "string" &&
      storage.launchFiles(unescaped(value)).length > 0
  );
}

/**
 * Makes the files a Test Case's inputs name outlive their Launch (ADR 0040):
 * a file of the artefacts, outputs or failed bucket, as a case saved from a
 * Launch or filled from the canvas has, expires with the Launch that made it,
 * so it is copied to the Project's Assets and the input names the copy. Other
 * values stay. A file already gone is a DataError that names its input.
 */
export async function keepInputFiles(
  currentUser: User,
  project: string,
  inputs: PrimitiveMap
): Promise<PrimitiveMap> {
  const kept = new Map(inputs);
  // one copy per file, also when several inputs name it
  const copies = new Map<string, string>();
  for (const [key, value] of inputs) {
    if (typeof value !== "string") {
      continue;
    }
    for (const url of storage.launchFiles(unescaped(value))) {
      if (copies.has(url)) {
        continue;
      }
      let buffer: Buffer;
      try {
        buffer = await storage.loadLaunchFile(url);
      } catch (e) {
        logger.warn(e, `Can't read the file of input ${key}`);
        throw new DataError(
          `The file of input "${key}" is no longer stored: upload it again`
        );
      }
      copies.set(url, await keepAsAsset(currentUser, project, buffer));
    }
    // both as written and as json text may write it, with `\/`
    let text = storage.replaceExpiringFiles(
      value,
      (url) => copies.get(url) ?? url
    );
    for (const [url, copy] of copies) {
      text = text.replaceAll(escaped(url), escaped(copy));
    }
    kept.set(key, text);
  }
  return kept;
}
