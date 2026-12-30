import { S3_BASE_URL } from "consts/s3";
import { format } from "date-fns";
import { DataError } from "types/errors";
import { getFileInfo } from "utils/files";
import { sid } from "utils/string";
import escapeRegExp from "lodash/escapeRegExp";
import { normalizeUrl, objectUrl, pathUnder } from "utils/url";
import {
  ARTEFACTS_BUCKET_NAME,
  ASSETS_BUCKET_NAME,
  FAILED_BUCKET_NAME,
  OUTPUTS_BUCKET_NAME,
} from "../consts/storage";
import * as s3 from "./s3";

async function upload(
  data: Buffer,
  fileName: string | null = null,
  bucket: string | null = null
): Promise<string> {
  return s3.upload(fileName, data, bucket);
}

async function getKey(data: Buffer, fileName: string | null = null) {
  return fileName
    ? (() => {
        const createdAt = new Date();
        const [y, m, d] = [
          format(createdAt, "yyyy"),
          format(createdAt, "MM"),
          format(createdAt, "dd"),
        ];
        return [[y, m, d].join("-"), fileName].join("_");
      })()
    : await (async () => {
        const { ext } = await getFileInfo(data);
        return `${sid()}.${ext}`;
      })();
}

export async function artefact(
  data: Buffer,
  fileName: string | null = null
): Promise<string> {
  return upload(data, await getKey(data, fileName), ARTEFACTS_BUCKET_NAME);
}

export async function output(
  data: Buffer,
  fileName: string | null = null
): Promise<string> {
  return upload(data, await getKey(data, fileName), OUTPUTS_BUCKET_NAME);
}

export async function asset(
  data: Buffer,
  fileName: string | null = null
): Promise<string> {
  return upload(data, fileName, ASSETS_BUCKET_NAME);
}

export function bucket(url: string): "artefacts" | "outputs" | "failed" | null {
  // stored URLs keep the base as written, normalized launch inputs lowercase it
  const path = pathUnder(url, S3_BASE_URL);
  if (path === null) {
    return null;
  }
  const bucket = path.substring(0, path.indexOf("/"));
  switch (bucket) {
    case OUTPUTS_BUCKET_NAME:
      return "outputs";
    case ARTEFACTS_BUCKET_NAME:
      return "artefacts";
    // not foreign: a Launch given such a file stores its own copy
    case FAILED_BUCKET_NAME:
      return "failed";
    default:
      return null;
  }
}

// a file of the artefacts or outputs bucket anywhere in a text: alone, in a
// "|" list, in JSON or in a sentence. A key is percent-encoded, so it ends at
// the first other character. One inside another URL, as a parameter or a path,
// belongs to that URL and is left alone.
const LAUNCH_FILE = new RegExp(
  `(?<![=/])(?:${[S3_BASE_URL, normalizeUrl(S3_BASE_URL).replace(/\/+$/, "")]
    .map(escapeRegExp)
    .join("|")})/(?:${[ARTEFACTS_BUCKET_NAME, OUTPUTS_BUCKET_NAME]
    .map(escapeRegExp)
    .join("|")})/[\\w%.~!*'()/-]*\\w`,
  "g"
);

/** The text with each artefacts or outputs URL in it replaced. */
export function replaceLaunchFiles(
  text: string,
  replace: (url: string) => string
): string {
  return text.replace(LAUNCH_FILE, (url) => replace(url));
}

// as LAUNCH_FILE, with the bucket for files of failed Launches, which expire
// too (ADR 0036)
const EXPIRING_FILE = new RegExp(
  `(?<![=/])(?:${[S3_BASE_URL, normalizeUrl(S3_BASE_URL).replace(/\/+$/, "")]
    .map(escapeRegExp)
    .join("|")})/(?:${[
    ARTEFACTS_BUCKET_NAME,
    OUTPUTS_BUCKET_NAME,
    ...(FAILED_BUCKET_NAME ? [FAILED_BUCKET_NAME] : []),
  ]
    .map(escapeRegExp)
    .join("|")})/[\\w%.~!*'()/-]*\\w`,
  "g"
);

/**
 * The URLs in a text of files that expire with their Launch: those of the
 * artefacts, outputs and failed buckets, each once.
 */
export function launchFiles(text: string): string[] {
  return [...new Set(text.match(EXPIRING_FILE) ?? [])];
}

/** The text with each URL that `launchFiles` finds in it replaced. */
export function replaceExpiringFiles(
  text: string,
  replace: (url: string) => string
): string {
  return text.replace(EXPIRING_FILE, (url) => replace(url));
}

/**
 * The contents of a file that expires with its Launch, by its URL. Throws
 * when the file is gone (ADR 0024).
 */
export async function loadLaunchFile(url: string): Promise<Buffer> {
  const path = pathUnder(url, S3_BASE_URL);
  const slash = path?.indexOf("/") ?? -1;
  if (path === null || slash < 0) {
    throw new DataError("Not a file of a launch");
  }
  const key = decodeURIComponent(path.substring(slash + 1));
  // a key Piper wrote has no dot segments: one could leave the bucket
  if (key.split("/").some((part) => part === "." || part === "..")) {
    throw new DataError("Not a file of a launch");
  }
  return s3.load(key, path.substring(0, slash));
}

/**
 * Copies an artefacts or outputs file to the bucket for files of failed
 * Launches, under the same key. Answers the copy's URL, or null when the file
 * is gone. The original stays: others may refer to it.
 */
export async function keepFailed(url: string): Promise<string | null> {
  const path = pathUnder(url, S3_BASE_URL);
  if (FAILED_BUCKET_NAME === null) {
    // the job was planned by a process that has it: fail, so that it runs again
    throw new DataError("FAILED_BUCKET_NAME is not set");
  }
  if (path === null) {
    return null;
  }
  const slash = path.indexOf("/");
  const key = (() => {
    try {
      return decodeURIComponent(path.substring(slash + 1));
    } catch {
      // not a key Piper wrote
      return null;
    }
  })();
  if (key === null) {
    return null;
  }
  const copied = await s3.copy(
    key,
    key,
    path.substring(0, slash),
    FAILED_BUCKET_NAME
  );
  return copied ? objectUrl(S3_BASE_URL, FAILED_BUCKET_NAME, key) : null;
}
