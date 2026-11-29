import mongo from "app/mongo";
import { toInstance } from "core-kit/packages/transform";
import { NodePackage } from "models/node-package";

/** An installed Node Package without its Nodes, or null when it is missing. */
export async function getNodePackage(_id: string): Promise<NodePackage | null> {
  const stored = await mongo.nodePackages.findOne({ _id });
  return stored ? toInstance(stored, NodePackage) : null;
}
