import mongo from "app/mongo";
import { mapTo, toPlain } from "core-kit/packages/transform";
import { NotFoundError } from "core-kit/types/errors";
import assign from "lodash/assign";
import { Node, NodeToUpdate, PipelineNodeUpdates } from "models/node";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { toModel } from "utils/models";

// what a Pipeline Node keeps of its own over a catalog update
const OWN_FIELDS = ["title", "arrange", "source", "locked", "isolated"];

function withoutOwnFields(node: Node) {
  const plain = toPlain(node);
  for (const field of OWN_FIELDS) {
    delete plain[field];
  }
  return plain;
}

/**
 * The catalog Nodes of a Project the user may view that have a greater
 * version in the catalog, by their id in the Pipeline.
 */
export async function checkNodeUpdates(
  currentUser: User,
  _id: string
): Promise<PipelineNodeUpdates> {
  const project = await loadProject(currentUser, _id, "view", "all");
  const { pipeline } = project;

  const updates = new Map<string, NodeToUpdate>();

  for (const [id, node] of pipeline.nodes) {
    if (node.source !== "catalog") {
      continue;
    }

    const { _id, version } = node;

    let updated!: Node;

    try {
      updated = toModel(
        await mongo.nodes.findOne({ _id, version: { $gt: version } }),
        Node
      );
    } catch (e) {
      if (e instanceof NotFoundError) {
        continue;
      }
      throw e;
    }

    updates.set(
      id,
      mapTo(
        {
          current: withoutOwnFields(node),
          changes: withoutOwnFields(updated),
          updated: (() => {
            const { title, arrange, source, locked, isolated } = node;
            assign(updated, { title, arrange, source, locked, isolated });
            return updated;
          })(),
        },
        NodeToUpdate
      )
    );
  }

  return mapTo({ updates }, PipelineNodeUpdates);
}
