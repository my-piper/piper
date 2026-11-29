import mongo from "app/mongo";
import { Node } from "models/node";
import { NodePackage } from "models/node-package";
import { User } from "models/user";
import { toModel, toModels } from "utils/models";
import { checkAdmin } from "utils/roles";

/**
 * A Node Package with its Nodes, as a package YAML holds it. Anyone may
 * export a public package, only admins the others.
 */
export async function exportNodePackage(
  currentUser: User,
  _id: string
): Promise<NodePackage> {
  const nodePackage = toModel(
    await mongo.nodePackages.findOne({ _id }),
    NodePackage
  );

  if (!nodePackage.public) {
    checkAdmin(currentUser);
  }

  const nodes = toModels(
    await mongo.nodes.find({ package: _id }).toArray(),
    Node
  );

  nodePackage.nodes = new Map<string, Node>();
  for (const node of nodes) {
    nodePackage.nodes.set(node._id, node);
  }

  delete nodePackage.cursor;
  return nodePackage;
}
