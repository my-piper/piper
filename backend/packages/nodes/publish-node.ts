import mongo from "app/mongo";
import { toPlain } from "core-kit/packages/transform";
import assign from "lodash/assign";
import { Node } from "models/node";
import { checkNodeIdFree } from "./script-node";

/**
 * Writes a Node to the catalog under the id, version, category and package
 * of its `catalog` entry, replacing the fields it sends.
 */
export async function publishNode(node: Node) {
  const {
    catalog: { _id, version, category },
  } = node;
  checkNodeIdFree(_id);
  assign(node, { _id, version, category, package: node.catalog.package });

  const plain = toPlain(node);
  plain["source"] = "catalog";
  delete plain["catalog"];

  await mongo.nodes.updateOne(
    { _id },
    { $set: plain },
    {
      upsert: true,
    }
  );
}
