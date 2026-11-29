import * as storage from "app/storage";
import sharp from "sharp";
import { sid } from "utils/string";

/**
 * Stores an uploaded file with the extension `ext` as an artefact, made black
 * and white first when `grayscale` is set, and returns its URL.
 */
export async function uploadArtefact(
  buffer: Buffer,
  ext: string,
  grayscale?: boolean
): Promise<string> {
  if (grayscale) {
    buffer = await sharp(buffer)
      .greyscale()
      .bandbool(sharp.bool.and)
      .png()
      .toBuffer();
  }

  const fileName = [sid(), ext].join(".");
  return await storage.artefact(buffer, fileName);
}
