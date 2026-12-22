import { NodeExecution } from "enums/node-execution";
import { Node } from "models/node";

/**
 * How long one call of a Node's script may run, by execution type; a repeat
 * gets the whole limit again. The hints in frontend/src/utils/node-execution.ts
 * repeat these numbers.
 */
export const SCRIPT_LIMITS_MS: Record<NodeExecution, number> = {
  [NodeExecution.rapid]: 3_000,
  [NodeExecution.regular]: 20_000,
  [NodeExecution.deferred]: 60_000,
  [NodeExecution.protracted]: 300_000,
};

/** The Node's execution type, `regular` when it sets none. */
export function executionOf({ execution }: Pick<Node, "execution">) {
  return execution in SCRIPT_LIMITS_MS ? execution : NodeExecution.regular;
}
