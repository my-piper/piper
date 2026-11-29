import mongo from "app/mongo";
import { ListedNodePackage } from "models/node-package";
import { toModels } from "utils/models";

/** Every installed Node Package with the number of its Nodes. */
export async function listNodePackages(): Promise<ListedNodePackage[]> {
  const [packages, counts] = await Promise.all([
    mongo.nodePackages.find({}).toArray(),
    mongo.nodes
      .aggregate<{
        _id: string;
        count: number;
      }>([{ $group: { _id: "$package", count: { $sum: 1 } } }])
      .toArray(),
  ]);
  const nodeCounts = new Map(counts.map(({ _id, count }) => [_id, count]));

  return toModels(
    packages.map((nodePackage) => ({
      ...nodePackage,
      nodeCount: nodeCounts.get(nodePackage._id) ?? 0,
    })),
    ListedNodePackage
  );
}
