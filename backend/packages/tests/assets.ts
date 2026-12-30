import mongo from "app/mongo";
import { S3_BASE_URL } from "consts/s3";
import { ASSETS_BUCKET_NAME } from "consts/storage";
import escapeRegExp from "lodash/escapeRegExp";
import { TestCase } from "models/test-case";
import { normalizeUrl } from "utils/url";

// a file of the assets bucket anywhere in a value: alone or in a list. A key
// is percent-encoded, so it ends at the first other character.
const ASSET_FILE = new RegExp(
  `(?<![=/])(?:${[S3_BASE_URL, normalizeUrl(S3_BASE_URL).replace(/\/+$/, "")]
    .map(escapeRegExp)
    .join("|")})/${escapeRegExp(ASSETS_BUCKET_NAME)}/[\\w%.~!*'()/-]*\\w`,
  "g"
);

/** The URLs of files of the assets bucket in an input's value. */
export function assetUrls(value: unknown): string[] {
  return typeof value === "string" ? (value.match(ASSET_FILE) ?? []) : [];
}

/**
 * Why each case can't run for its files, by the case's `_id`: an input that
 * names a file of the assets bucket whose Asset was deleted (ADR 0040). The
 * file itself may still be stored, so only the Asset tells. Files from
 * elsewhere are not checked.
 */
export async function deletedAssetProblems(
  cases: Pick<TestCase, "_id" | "inputs">[]
): Promise<Map<string, string[]>> {
  const used = cases.flatMap(({ inputs }) =>
    [...(inputs ?? new Map()).values()].flatMap(assetUrls)
  );
  if (used.length === 0) {
    return new Map();
  }
  const kept = new Set(
    (
      await mongo.assets
        .find<{
          url: string;
        }>({ url: { $in: [...new Set(used)] } }, { projection: { url: 1 } })
        .toArray()
    ).map(({ url }) => url)
  );
  return new Map(
    cases.map(({ _id, inputs }) => [
      _id,
      [...(inputs ?? new Map())]
        .filter(([, value]) => assetUrls(value).some((url) => !kept.has(url)))
        .map(
          ([key]) => `The file of input "${key}" was deleted from the assets`
        ),
    ])
  );
}
