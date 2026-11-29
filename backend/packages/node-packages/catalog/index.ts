import { createLogger } from "core-kit/packages/logger";
import { NodePackage } from "models/node-package";
import {
  checkNotBuiltin,
  checkOwnership,
  checkVersion,
  currentPackage,
  validatePackage,
} from "./rules";
import { PackageSource, readSource } from "./sources";
import { notifyUpdated, writeCatalog, writeRegistry } from "./write";

export { validatePackage } from "./rules";
export { importSource } from "./sources";
export type { PackageSource, SourceKind } from "./sources";

export type Published = {
  // the catalog entry as stored, without Nodes
  nodePackage: NodePackage;
  // ids of the Nodes this version published; empty for an edit
  nodes: string[];
  // archive files left out of the registry
  dropped: string[];
  // the periodic update found this version installed already
  skipped: boolean;
};

/**
 * The one gate into the Node Package catalog. Every source passes the same
 * checks before anything is written: the package schema, the Core Package
 * id (ADR 0010), a version greater than the installed one and Nodes that no
 * other package owns (ADR 0003). Then it writes the Package Registry, the
 * catalog, and tells admins' package pages.
 */
export async function publish(source: PackageSource): Promise<Published> {
  const logger = createLogger("package-catalog");

  const { nodePackage, withNodes, files, dropped } = await readSource(source);
  const { _id, version } = nodePackage;

  checkNotBuiltin(_id);
  validatePackage(nodePackage, withNodes);
  const nodes = withNodes ? [...nodePackage.nodes.keys()] : [];

  const current = await currentPackage(_id);
  if (source.kind === "update" && current?.version === version) {
    logger.debug(`Package ${_id} already has version ${version}; skip`);
    return { nodePackage: current, nodes: [], dropped: [], skipped: true };
  }
  checkVersion(source.kind, nodePackage, current);
  if (withNodes) {
    await checkOwnership(_id, nodes);
  }

  await writeRegistry(nodePackage, files);
  const stored = await writeCatalog(nodePackage, withNodes);
  notifyUpdated(_id);

  logger.info(`Published ${_id}@${version} from ${source.kind}`);
  return { nodePackage: stored, nodes, dropped, skipped: false };
}
