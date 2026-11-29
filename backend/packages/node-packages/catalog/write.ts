import mongo from "app/mongo";
import { PACKAGES_ROOM } from "consts/rooms";
import { notify } from "core-kit/packages/io";
import { createLogger } from "core-kit/packages/logger";
import { toPlain } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import assign from "lodash/assign";
import { PackageUpdatedEvent } from "models/events";
import { NodePackage } from "models/node-package";
import { getFile, hasFile, putFile } from "packages/registry/files";
import { ulid } from "ulid";
import { MANIFEST } from "../archive";

async function sameFiles(
  _id: string,
  version: number,
  files: Map<string, Buffer>
): Promise<boolean> {
  for (const [path, data] of files) {
    const stored = await getFile(_id, version, path);
    if (!stored || !stored.equals(data)) {
      return false;
    }
  }
  return true;
}

/**
 * Writes an archive's files to the Package Registry. `package.yaml` goes
 * last and marks the version complete: an upload that failed before it may
 * be retried, a complete version is never overwritten, and the same archive
 * sent again after the catalog write failed writes nothing new.
 */
export async function writeRegistry(
  { _id, version }: NodePackage,
  files: Map<string, Buffer>
) {
  if (files.size === 0) {
    return;
  }
  if (await hasFile(_id, version, MANIFEST)) {
    // The version check passed, so the catalog never got this version: a
    // retry after the catalog write failed. The same files resume it.
    if (await sameFiles(_id, version, files)) {
      return;
    }
    throw new DataError(
      `Package ${_id} version ${version} is already in the registry; publish a greater version`
    );
  }
  createLogger("package-catalog").info(
    `Write ${files.size} files of ${_id}@${version} to registry`
  );
  const ordered = [...files.keys()].sort(
    (a, b) => Number(a === MANIFEST) - Number(b === MANIFEST)
  );
  for (const path of ordered) {
    await putFile(_id, version, path, files.get(path));
  }
}

/** Upserts the package's Nodes (when it brings them) and its description. */
export async function writeCatalog(
  nodePackage: NodePackage,
  withNodes: boolean
): Promise<NodePackage> {
  const logger = createLogger("package-catalog");
  const { _id, nodes } = nodePackage;

  if (withNodes) {
    logger.info(`Update ${nodes.size} nodes of ${_id}`);
    const bulk = [];
    for (const [nodeId, node] of nodes) {
      assign(node, { package: _id, locked: true });
      bulk.push({
        updateOne: {
          filter: { _id: nodeId },
          update: { $set: toPlain(node) },
          upsert: true,
        },
      });
    }
    await mongo.nodes.bulkWrite(bulk);
  }

  logger.info(`Update package ${_id}`);
  const stored = new NodePackage({ ...nodePackage, cursor: ulid() });
  delete stored.nodes;
  await mongo.nodePackages.updateOne(
    { _id },
    { $set: toPlain(stored) },
    { upsert: true }
  );
  return stored;
}

export function notifyUpdated(_id: string) {
  notify(
    PACKAGES_ROOM,
    "package_updated",
    new PackageUpdatedEvent({ nodePackage: _id })
  );
}
