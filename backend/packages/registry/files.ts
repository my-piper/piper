import { BUILTIN_PACKAGES, BUILTIN_PACKAGES_PATH } from "consts/registry";
import { readFile } from "node:fs/promises";
import { join, posix, resolve, sep } from "node:path";
import { s3Store } from "./s3-store";

// Package Registry files. Built-in packages are served from the image and are
// never written; every other package lives in the store.

export async function putFile(
  nodePackage: string,
  version: number,
  path: string,
  data: Buffer
): Promise<void> {
  if (BUILTIN_PACKAGES.has(nodePackage)) {
    throw new Error(`${nodePackage} is built into Piper and can't be written`);
  }
  await s3Store.put(nodePackage, version, path, data);
}

export async function getFile(
  nodePackage: string,
  version: number,
  path: string
): Promise<Buffer | null> {
  if (BUILTIN_PACKAGES.has(nodePackage)) {
    return builtinFile(nodePackage, version, path);
  }
  return s3Store.get(nodePackage, version, path);
}

export async function hasFile(
  nodePackage: string,
  version: number,
  path: string
): Promise<boolean> {
  if (BUILTIN_PACKAGES.has(nodePackage)) {
    return (await builtinFile(nodePackage, version, path)) !== null;
  }
  return s3Store.has(nodePackage, version, path);
}

// A file of a built-in package version, or null when it has none or the path
// isn't a plain path inside that version, as the server requires. Checked
// here too: other callers pass paths as well.
async function builtinFile(
  nodePackage: string,
  version: number,
  path: string
): Promise<Buffer | null> {
  const base = join(BUILTIN_PACKAGES_PATH, nodePackage, String(version));
  const target = resolve(base, path);
  if (
    path.includes("\0") ||
    posix.normalize(path) !== path ||
    path.startsWith("/") ||
    path.split("/").includes("..") ||
    !target.startsWith(base + sep)
  ) {
    return null;
  }
  try {
    return await readFile(target);
  } catch (e) {
    if (
      ["ENOENT", "EISDIR", "ENOTDIR"].includes(
        (e as NodeJS.ErrnoException).code ?? ""
      )
    ) {
      return null;
    }
    throw e;
  }
}
