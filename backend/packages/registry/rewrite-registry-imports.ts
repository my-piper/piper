import mongo from "app/mongo";
import { nodesWithRegistryImports } from "./registry-imports";

/**
 * Rewrites registry URLs under `hosts` in the node scripts of Projects and
 * Deploys to `registry:` references; launch history is left as it ran.
 * `changed` hears of each document with such scripts, before it is written.
 * Without `apply` nothing is written.
 */
export async function rewriteRegistryImports(
  hosts: string[],
  apply: boolean,
  changed: (collection: string, id: unknown, nodes: string[]) => void
): Promise<void> {
  for (const [name, collection] of [
    ["projects", mongo.projects],
    ["deploys", mongo.deploys],
  ] as const) {
    const cursor = collection.find({}, { projection: { "pipeline.nodes": 1 } });
    for await (const document of cursor) {
      const { pipeline } = document as {
        pipeline?: { nodes?: Record<string, { script?: string }> };
      };
      const scripts = nodesWithRegistryImports(pipeline?.nodes, hosts);
      const keys = Object.keys(scripts);
      if (keys.length === 0) continue;
      changed(name, document._id, keys);
      if (apply) {
        await collection.updateOne(
          { _id: document._id },
          {
            $set: Object.fromEntries(
              keys.map((key) => [`pipeline.nodes.${key}.script`, scripts[key]])
            ),
          }
        );
      }
    }
  }
}
