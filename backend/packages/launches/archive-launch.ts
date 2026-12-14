import mongo from "app/mongo";
import { toPlain } from "utils/transform";
import { liveState } from "./live-state";

// a single archived value larger than this is replaced by its size
export const ARCHIVE_VALUE_LIMIT = 1024 * 1024;
// below MongoDB's 16 MB document limit, with room for the field names
export const ARCHIVE_NODE_LIMIT = 15 * 1024 * 1024;

export type Truncated = { truncated: true; size: number };

export type ArchivedNode = {
  _id: string;
  launch: string;
  node: string;
  status: object | Truncated | null;
  state: object | Truncated | null;
  progress: object | Truncated | null;
  inputs: object | Truncated;
  outputs: object | Truncated | null;
  children: object | null;
  logs: { lines: object[]; dropped: number; truncated?: true };
};

const sizeOf = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value) ?? "");

// the value, or its size when it is too large to archive
function fit<T>(value: T): T | Truncated {
  if (value === null || value === undefined) {
    return value;
  }
  const size = sizeOf(value);
  return size > ARCHIVE_VALUE_LIMIT ? { truncated: true, size } : value;
}

/**
 * Archives a Launch from its live state into Mongo: its pipeline, errors and
 * failures on the `launches` document, and one `launchNodes` document per
 * Node with its status, state, progress, inputs, outputs, Child Launches and
 * logs. Not archived: the environment, locks, heartbeats, jobs and timings.
 * Archiving again replaces what an earlier run wrote. Answers false when the
 * live state or the Launch's document is gone.
 */
export async function archiveLaunch(id: string): Promise<boolean> {
  const launch = await liveState.get(id);
  if (!launch) {
    return false;
  }

  const nodes: ArchivedNode[] = [];
  for (const [node, definition] of launch.pipeline.nodes) {
    const [inputs, outputs, status, state, progress, children, logs] =
      await Promise.all([
        liveState.inputs(id, node, definition.inputs ?? new Map()),
        liveState.nodeOutputs(id, node),
        liveState.status(id, node),
        liveState.state(id, node),
        liveState.progress(id, node),
        liveState.children(id, node),
        liveState.logs(id, node),
      ]);
    nodes.push(
      withinLimit({
        _id: `${id}:${node}`,
        launch: id,
        node,
        status: fit(status),
        state: fit(state),
        progress: fit(progress),
        inputs: fit(inputs),
        outputs: fit(outputs),
        children,
        logs,
      })
    );
  }

  const { errors, failures } = await liveState.errorsWithFailures(id);

  // values go in as $literal: user data may hold keys with "." or "$" (#815).
  // The Launch first: a Launch deleted meanwhile gets no Nodes to orphan.
  const { matchedCount } = await mongo.launches.updateOne({ _id: id }, [
    {
      $set: {
        pipeline: { $literal: toPlain(launch.pipeline) },
        errors: { $literal: errors },
        failures: { $literal: failures.map((failure) => toPlain(failure)) },
      },
    },
  ]);
  if (matchedCount === 0) {
    return false;
  }
  if (nodes.length > 0) {
    await mongo.launchNodes.bulkWrite(
      nodes.map((node) => ({
        updateOne: {
          filter: { _id: node._id },
          update: [{ $replaceWith: { $literal: node } }],
          upsert: true,
        },
      }))
    );
  }
  return true;
}

// a Node document still too large loses its log lines first
function withinLimit(node: ArchivedNode): ArchivedNode {
  if (sizeOf(node) <= ARCHIVE_NODE_LIMIT) {
    return node;
  }
  const { lines, dropped } = node.logs;
  return {
    ...node,
    logs: { lines: [], dropped: dropped + lines.length, truncated: true },
  };
}
