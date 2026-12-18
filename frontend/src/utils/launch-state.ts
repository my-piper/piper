import { LaunchStatusValue } from "src/models/launch";
import { LaunchRunStatus } from "src/models/launch-run";
import { NodeState } from "src/models/node";

/**
 * A node's state as the canvas sees it: its backend status, or a local
 * `queued` (a flow delivered a value, its job has not started yet) or
 * `waiting` (its job ran but not every input has arrived).
 */
export type NodeRunState = NodeState | "queued" | "waiting";

export type LaunchState = "running" | "failed" | "stopped" | "done" | "idle";

export interface LaunchGraph {
  /** Node ids of the pipeline. */
  nodes: string[];
  /** Node-to-node flows; pipeline input flows never start a node. */
  flows: { from: string; to: string }[];
  /** The nodes the launch starts at: `inclusive` nodes or `start.nodes`. */
  start: string[];
}

/**
 * The launch state for the canvas pill.
 *
 * Only the main workflow counts: the nodes reachable from the start nodes
 * through flows, plus any node that ran anyway (a script's `next()` can kick
 * a node no flow leads to). A counted node is finished when it is `done`, or
 * when it never got a value although everything upstream of it finished (a
 * skipped branch). Nodes outside the workflow that never ran are ignored.
 *
 * An interrupt marks the nodes that were running `stopped`, so a launch with a
 * stopped node and none running is Stopped, also after a reload. A failed
 * node wins: a fatal error interrupts the rest of its launch.
 *
 * This is not the backend's `pipeline_done`, which fires once every pipeline
 * output is filled: the pill keeps showing Running while a node after the
 * outputs still runs.
 */
export function launchState(
  graph: LaunchGraph,
  states: Record<string, NodeRunState>,
): LaunchState | null {
  const known = new Set(graph.nodes);
  const stateOf = (id: string) => (known.has(id) ? states[id] : undefined);
  const ran = graph.nodes.filter((id) => stateOf(id) !== undefined);
  if (ran.length <= 0) {
    return null;
  }
  if (ran.some((id) => ["running", "queued"].includes(stateOf(id)!))) {
    return "running";
  }

  const counted = reachable(graph);
  ran.forEach((id) => counted.add(id));
  if ([...counted].some((id) => stateOf(id) === "error")) {
    return "failed";
  }
  if (ran.some((id) => stateOf(id) === "stopped")) {
    return "stopped";
  }

  return finished(graph, counted, stateOf).size === counted.size
    ? "done"
    : "idle";
}

const ENDED: Record<LaunchRunStatus, LaunchState> = {
  done: "done",
  error: "failed",
  interrupted: "stopped",
};

/**
 * The pill of a Launch that ended: its status wins over what the node states
 * tell, so the pill agrees with the launches list. A Launch interrupted with
 * no node running has no stopped node, so its nodes alone read Done or Idle,
 * and one that never ran a node shows nothing. While the canvas still sees a
 * node run the pill stays Running, as `launchState` explains.
 */
export function endedState(
  seen: LaunchState | null,
  ended: LaunchStatusValue | null | undefined,
): LaunchState | null {
  return seen === "running" || !ended || !Object.hasOwn(ENDED, ended)
    ? seen
    : ENDED[ended as LaunchRunStatus];
}

function reachable({ nodes, flows, start }: LaunchGraph) {
  const known = new Set(nodes);
  const seen = new Set(start.filter((id) => known.has(id)));
  const queue = [...seen];
  while (queue.length > 0) {
    const from = queue.shift();
    for (const flow of flows) {
      if (flow.from === from && known.has(flow.to) && !seen.has(flow.to)) {
        seen.add(flow.to);
        queue.push(flow.to);
      }
    }
  }
  return seen;
}

/**
 * Greatest fixpoint, so a skipped branch that loops back on itself still
 * counts as finished: assume every node without a state is skipped, then drop
 * the ones with an unfinished node upstream until nothing changes.
 */
function finished(
  { flows, start }: LaunchGraph,
  counted: Set<string>,
  stateOf: (id: string) => NodeRunState | undefined,
) {
  const starts = new Set(start);
  const result = new Set(
    [...counted].filter((id) => {
      const state = stateOf(id);
      return state === "done" || (state === undefined && !starts.has(id));
    }),
  );

  let changed = true;
  while (changed) {
    changed = false;
    for (const id of result) {
      if (stateOf(id) !== undefined) {
        continue;
      }
      const blocked = flows.some(
        (flow) =>
          flow.to === id && counted.has(flow.from) && !result.has(flow.from),
      );
      if (blocked) {
        result.delete(id);
        changed = true;
      }
    }
  }
  return result;
}

/** How far a launch got, counted over every node of its pipeline. */
export interface NodeProgress {
  done: number;
  failed: number;
  running: number;
  total: number;
}

export function nodeProgress(
  nodes: string[],
  states: Record<string, NodeRunState>,
): NodeProgress {
  const count = (...wanted: NodeRunState[]) =>
    nodes.filter((id) => wanted.includes(states[id])).length;
  return {
    done: count("done"),
    failed: count("error"),
    running: count("running", "queued"),
    total: nodes.length,
  };
}
