import ajv from "app/ajv";
import mongo from "app/mongo";
import { BUILTIN_PACKAGES } from "consts/registry";
import { createLogger } from "core-kit/packages/logger";
import { toInstance } from "core-kit/packages/transform";
import { DataError, NotFoundError } from "core-kit/types/errors";
import { Node } from "models/node";
import { NodePackage } from "models/node-package";
import { checkNodeIdFree } from "packages/nodes/script-node";
import SCHEMAS from "schemas/compiled.json" with { type: "json" };
import { SourceKind } from "./sources";

const validateSchema = ajv.compile(SCHEMAS.nodePackage);

/** The package schema, and Nodes when the source brings them. */
export function validatePackage(nodePackage: NodePackage, withNodes = true) {
  if (!validateSchema(nodePackage)) {
    const errors = validateSchema.errors ?? [];
    createLogger("package-catalog").error(JSON.stringify(errors));
    throw new DataError(
      "Node package schema invalid",
      errors.map((e) => `${e.propertyName || e.instancePath}: ${e.message}`)
    );
  }

  if (!withNodes) {
    return;
  }
  if (!nodePackage.nodes || nodePackage.nodes.size <= 0) {
    throw new DataError("Package has no nodes");
  }
  for (const nodeId of nodePackage.nodes.keys()) {
    checkNodeIdFree(nodeId);
  }
}

// The Core Package ships in the image and is served before the bucket: a
// catalog entry or registry files under its id would shadow nothing and
// mislead everyone (ADR 0010).
export function checkNotBuiltin(_id: string) {
  if (BUILTIN_PACKAGES.has(_id)) {
    throw new DataError(`${_id} is built into Piper and can't be uploaded`);
  }
}

export async function currentPackage(_id: string): Promise<NodePackage | null> {
  const plain = await mongo.nodePackages.findOne({ _id });
  return plain ? toInstance(plain, NodePackage) : null;
}

/**
 * A published version's code never changes: Deploys and Launches keep the
 * registry reference of the version they were built with, and Deno caches
 * registry files by URL. So every publish, an edit of the description too,
 * must bring a greater version (ADR 0003).
 */
export function checkVersion(
  kind: SourceKind,
  nodePackage: NodePackage,
  current: NodePackage | null
) {
  const { _id, version } = nodePackage;
  if (kind === "add" && current) {
    throw new DataError(`Package ${_id} already exists`);
  }
  if (kind === "edit" && !current) {
    throw new NotFoundError(`Package ${_id} not found`);
  }
  if (current && current.version >= version) {
    throw new DataError(
      `Package ${_id} already has version ${current.version}; publish a greater version`
    );
  }
}

/** A package publishes only Nodes that are new or already its own. */
export async function checkOwnership(_id: string, nodes: string[]) {
  const existing = (
    await mongo.nodes.find({ _id: { $in: nodes } }).toArray()
  ).map((plain) => toInstance(plain, Node));
  const foreign = existing.filter((n) => !!n.package && n.package !== _id);
  if (foreign.length > 0) {
    throw new DataError(
      "Nodes belong to other packages",
      foreign.map((n) => `${n._id}: ${n.package}`)
    );
  }
}
