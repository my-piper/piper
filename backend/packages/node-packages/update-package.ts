import ajv from "app/ajv";
import mongo from "app/mongo";
import axios from "axios";
import { notify } from "core-kit/packages/io";
import { createLogger } from "core-kit/packages/logger";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import assign from "lodash/assign";
import { PackageUpdatedEvent } from "models/events";
import { Node } from "models/node";
import { NodePackage } from "models/node-package";
import { checkNodeIdFree } from "packages/nodes/script-node";
import SCHEMAS from "schemas/compiled.json" with { type: "json" };
import { ulid } from "ulid";
import { toModels } from "utils/http";
import * as YAML from "yaml";
import { PACKAGES_ROOM } from "consts/rooms";

export async function importPackage(source: string) {
  const logger = createLogger("import-package");

  let yaml = source;
  if (/^http/.test(source)) {
    logger.info(`Import from URL ${source}`);
    const { data } = await axios(source);
    yaml = data;
  } else {
    logger.info("Import from YAML");
  }

  let json: object;
  try {
    json = YAML.parse(yaml);
  } catch {
    throw new DataError("YAML parse error");
  }

  const nodePackage = toInstance(json, NodePackage);

  await uploadPackage(nodePackage);
}

export function validatePackage(nodePackage: NodePackage) {
  const validate = ajv.compile(SCHEMAS.nodePackage);
  if (!validate(nodePackage)) {
    const { errors } = validate;
    createLogger("update-package").error(JSON.stringify(errors));
    throw new DataError(
      "Node package schema invalid",
      errors.map((e) => `${e.propertyName || e.instancePath}: ${e.message}`)
    );
  }

  if (nodePackage.nodes.size <= 0) {
    throw new DataError("Package has no nodes");
  }
  for (const nodeId of nodePackage.nodes.keys()) {
    checkNodeIdFree(nodeId);
  }
}

async function currentVersion(_id: string): Promise<number | null> {
  const plain = await mongo.nodePackages.findOne({ _id });
  return plain ? toInstance(plain, NodePackage).version : null;
}

// A published version's code never changes: Deploys and Launches keep the
// registry reference of the version they were built with, and Deno caches
// registry files by URL. So each upload must bring a greater version (ADR 0003).
async function checkVersion(_id: string, version: number) {
  const current = await currentVersion(_id);
  if (current !== null && current >= version) {
    throw new DataError(
      `Package ${_id} already has version ${current}; publish a greater version`
    );
  }
}

async function checkOwnership(_id: string, nodes: string[]) {
  const existing = toModels(
    await mongo.nodes.find({ _id: { $in: nodes } }).toArray(),
    Node
  );
  const foreign = existing.filter((n) => !!n.package && n.package !== _id);
  if (foreign.length > 0) {
    throw new DataError(
      "Nodes belong to other packages",
      foreign.map((n) => `${n._id}: ${n.package}`)
    );
  }
}

// Every way a package reaches Piper (YAML or URL import, the periodic update,
// a Package Archive) passes these checks before anything is written.
export async function checkPackage(nodePackage: NodePackage) {
  validatePackage(nodePackage);

  const { _id, version } = nodePackage;
  await checkVersion(_id, version);
  await checkOwnership(_id, [...nodePackage.nodes.keys()]);
}

export type UploadOptions = {
  // The periodic update sees the version it already installed as nothing to do.
  skipSameVersion?: boolean;
};

export async function uploadPackage(
  nodePackage: NodePackage,
  { skipSameVersion = false }: UploadOptions = {}
) {
  if (
    skipSameVersion &&
    (await currentVersion(nodePackage._id)) === nodePackage.version
  ) {
    createLogger("update-package").debug(
      `Package ${nodePackage._id} already has version ${nodePackage.version}; skip`
    );
    return;
  }

  await checkPackage(nodePackage);
  await writePackage(nodePackage);
}

// Writes a package that passed checkPackage; call uploadPackage otherwise.
export async function writePackage(nodePackage: NodePackage) {
  const logger = createLogger("update-package");

  const { _id, nodes } = nodePackage;

  logger.info("Update nodes");

  const bulk = [];
  for (const [nodeId, node] of nodes) {
    logger.info(`Update node ${nodeId}`);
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

  logger.info("Update package");

  assign(nodePackage, { cursor: ulid() });

  const plain = toPlain(nodePackage);
  delete plain["nodes"];

  await mongo.nodePackages.updateOne(
    { _id },
    { $set: plain },
    { upsert: true }
  );

  notify(
    PACKAGES_ROOM,
    "package_updated",
    new PackageUpdatedEvent({
      nodePackage: _id,
    })
  );
}
