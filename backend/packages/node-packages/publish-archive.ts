import { createLogger } from "core-kit/packages/logger";
import { DataError } from "core-kit/types/errors";
import { hasFile, putFile } from "packages/registry/files";
import { MANIFEST, readArchive } from "./archive";
import { checkPackage, writePackage } from "./update-package";

export type PublishedArchive = {
  nodePackage: string;
  version: number;
  nodes: string[];
  dropped: string[];
};

export async function publishArchive(data: Buffer): Promise<PublishedArchive> {
  const logger = createLogger("publish-archive");

  const { nodePackage, files, dropped } = readArchive(data);
  // Checked before the registry files are written, so a refused upload
  // leaves nothing behind.
  await checkPackage(nodePackage);

  const { _id, version } = nodePackage;
  const nodes = [...nodePackage.nodes.keys()];

  // package.yaml is written last and marks a version as complete: an upload
  // that failed before it may be retried, a complete one is never overwritten.
  if (await hasFile(_id, version, MANIFEST)) {
    throw new DataError(
      `Package ${_id} version ${version} is already in the registry; publish a greater version`
    );
  }
  logger.info(`Write ${files.size} files of ${_id}@${version} to registry`);
  const ordered = [...files.keys()].sort(
    (a, b) => Number(a === MANIFEST) - Number(b === MANIFEST)
  );
  for (const path of ordered) {
    await putFile(_id, version, path, files.get(path));
  }

  await writePackage(nodePackage);

  return { nodePackage: _id, version, nodes, dropped };
}
