import mongo from "app/mongo";
import { mapTo, toPlain } from "utils/transform";
import { NotFoundError } from "types/errors";
import assign from "lodash/assign";
import { Node, NodeToUpdate, PipelineNodeUpdates } from "models/node";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { SCRIPT_NODE_SOURCE } from "packages/nodes/script-node";
import {
  isRegistryScript,
  parseRegistryScript,
} from "packages/registry/reference";
import { toModel } from "utils/models";

// what a Pipeline Node keeps of its own over a catalog update; it takes the
// catalog's `source`, so a legacy `catalog` Node becomes a package Node
const OWN_FIELDS = ["title", "arrange", "locked", "isolated"];

// Nodes that are the user's own and never come from the catalog
const OWN_SOURCES = new Set([SCRIPT_NODE_SOURCE, "deploy"]);

function withoutOwnFields(node: Node) {
  const plain = toPlain(node);
  for (const field of OWN_FIELDS) {
    delete plain[field];
  }
  return plain;
}

function packageVersion(script: string) {
  return isRegistryScript(script) ? parseRegistryScript(script) : null;
}

/**
 * Whether the catalog Node is newer than the Pipeline Node: a greater Node
 * version, or a greater version of the same Node Package its script loads
 * from (authors don't bump a Node's version on every package release).
 */
function isNewer(node: Node, catalog: Node) {
  if (catalog.version > node.version) {
    return true;
  }
  const current = packageVersion(node.script);
  const latest = packageVersion(catalog.script);
  return (
    !!current &&
    !!latest &&
    current.nodePackage === latest.nodePackage &&
    latest.version > current.version
  );
}

async function findCatalogNode(_id: string): Promise<Node | null> {
  try {
    return toModel(await mongo.nodes.findOne({ _id }), Node);
  } catch (e) {
    if (e instanceof NotFoundError) {
      return null;
    }
    throw e;
  }
}

/**
 * The Nodes of a Project the user may view that have a newer version in the
 * catalog, by their id in the Pipeline. A Pipeline Node matches the catalog
 * Node with its `_id`, whatever its source, except Script and Deploy Nodes.
 */
export async function checkNodeUpdates(
  currentUser: User,
  _id: string
): Promise<PipelineNodeUpdates> {
  const project = await loadProject(currentUser, _id, "view", "all");
  const { pipeline } = project;

  const updates = new Map<string, NodeToUpdate>();

  for (const [id, node] of pipeline.nodes) {
    if (OWN_SOURCES.has(node.source)) {
      continue;
    }

    const updated = await findCatalogNode(node._id);
    if (!updated || !isNewer(node, updated)) {
      continue;
    }

    updates.set(
      id,
      mapTo(
        {
          current: withoutOwnFields(node),
          changes: withoutOwnFields(updated),
          // an own field the Pipeline Node leaves unset stays unset
          updated: assign(
            updated,
            Object.fromEntries(OWN_FIELDS.map((f) => [f, node[f]]))
          ),
        },
        NodeToUpdate
      )
    );
  }

  return mapTo({ updates }, PipelineNodeUpdates);
}
