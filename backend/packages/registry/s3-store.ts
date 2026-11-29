import { exists, load, putPrivate } from "app/s3";
import { REGISTRY_BUCKET_NAME } from "consts/registry";
import { contentType } from "./content-type";
import { RegistryStore } from "./store";

function fileKey(nodePackage: string, version: number, path: string) {
  return [nodePackage, version, path].join("/");
}

/** The Package Registry in its private S3 bucket. Unit tests swap it. */
export const s3Store: RegistryStore = {
  async put(nodePackage, version, path, data) {
    await putPrivate(
      fileKey(nodePackage, version, path),
      data,
      REGISTRY_BUCKET_NAME,
      contentType(path)
    );
  },

  async get(nodePackage, version, path) {
    try {
      return await load(
        fileKey(nodePackage, version, path),
        REGISTRY_BUCKET_NAME
      );
    } catch (e) {
      if ((e as Error).message === "File not found") {
        return null;
      }
      throw e;
    }
  },

  has(nodePackage, version, path) {
    return exists(fileKey(nodePackage, version, path), REGISTRY_BUCKET_NAME);
  },
};
