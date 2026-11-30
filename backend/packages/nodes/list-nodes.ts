import mongo from "app/mongo";
import { toInstance, toPlain } from "core-kit/packages/transform";
import escapeRegExp from "lodash/escapeRegExp";
import pick from "lodash/pick";
import { CatalogNode } from "models/node";
import { NodePackage } from "models/node-package";
import { toModels } from "utils/models";
import { hasInputOf } from "./accepts";
import { matchesScriptNode, scriptNode } from "./script-node";

// the fields of a Node the catalog shows
const PROJECTION = {
  _id: 1,
  title: 1,
  category: 1,
  thumbnail: 1,
  version: 1,
  tags: 1,
  order: 1,
  package: 1,
};

export type NodesQuery = {
  /** Text the title contains, in any case. */
  search?: string;
  /** Only nodes with an input of one of these types. */
  accepts: string[];
};

/**
 * The catalog: its Nodes with the titles of their Node Packages, and the
 * Script Node first when it matches.
 */
export async function listNodes({
  search,
  accepts,
}: NodesQuery): Promise<CatalogNode[]> {
  const nodes = toModels(
    await mongo.nodes
      .find(
        {
          ...(search
            ? {
                title: { $regex: new RegExp(escapeRegExp(search), "i") },
              }
            : {}),
          ...(accepts.length > 0 ? { $expr: hasInputOf(accepts) } : {}),
        },
        { projection: PROJECTION }
      )
      .toArray(),
    CatalogNode
  );
  await withPackageTitles(nodes);

  // The Script Node has no inputs until its author adds them.
  if (accepts.length > 0 || !matchesScriptNode(search)) {
    return nodes;
  }
  return [
    toInstance(
      pick(toPlain(scriptNode()), Object.keys(PROJECTION)),
      CatalogNode
    ),
    ...nodes,
  ];
}

/** Adds the title of each node's Node Package, so the catalog can group nodes by it. */
async function withPackageTitles(nodes: CatalogNode[]) {
  const ids = [...new Set(nodes.map((node) => node.package).filter(Boolean))];
  if (ids.length === 0) {
    return;
  }
  const packages = toModels(
    await mongo.nodePackages
      .find({ _id: { $in: ids } }, { projection: { title: 1 } })
      .toArray(),
    NodePackage
  );
  const titles = new Map(packages.map(({ _id, title }) => [_id, title]));
  for (const node of nodes) {
    const packageTitle = titles.get(node.package);
    if (packageTitle) {
      node.packageTitle = packageTitle;
    }
  }
}
