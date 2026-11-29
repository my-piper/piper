import mongo from "app/mongo";
import { Node } from "models/node";
import { toModel } from "utils/models";
import { SCRIPT_NODE_ID, scriptNode } from "./script-node";

/** A catalog Node, or the Script Node, without its catalog entry. */
export async function getNode(_id: string): Promise<Node> {
  if (_id === SCRIPT_NODE_ID) {
    return scriptNode();
  }

  const node = toModel(await mongo.nodes.findOne({ _id }), Node);
  delete node.catalog;
  return node;
}
