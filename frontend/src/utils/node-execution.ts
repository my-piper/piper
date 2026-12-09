import { NodeExecution } from "src/enums/node-execution";
import { Node } from "src/models/node";
import { isDeployNode } from "src/utils/deploy-node";

/** Each execution mode's name, as the script editor, canvas and drawer show it. */
export const EXECUTION_LABELS: Record<NodeExecution, string> = {
  [NodeExecution.rapid]: $localize`:@@label.rapid:Rapid`,
  [NodeExecution.regular]: $localize`:@@label.regular:Regular`,
  [NodeExecution.deferred]: $localize`:@@label.deferred:Deferred`,
  [NodeExecution.protracted]: $localize`:@@label.protracted:Protracted`,
};

// The time limits repeat getTimeout() in backend/jobs/process-node/execute-node.ts.
/** What each execution mode is for, and how long its script may run. */
export const EXECUTION_HINTS: Record<NodeExecution, string> = {
  [NodeExecution.rapid]: $localize`:@@hint.execution_rapid:Quick, lightweight work such as transforming data or simple lookups. The script must finish within 3 s.`,
  [NodeExecution.regular]: $localize`:@@hint.execution_regular:The default for most nodes, such as ordinary API calls. The script must finish within 20 s.`,
  [NodeExecution.deferred]: $localize`:@@hint.execution_deferred:Slower work such as AI model calls or heavy API requests. Fewer nodes run at once. The script must finish within 60 s.`,
  [NodeExecution.protracted]: $localize`:@@hint.execution_protracted:Long-running work such as processing media or large files. The script must finish within 5 min. To wait longer, return repeat.`,
};

/**
 * The mode a Node's jobs run with. A Deploy node only starts and polls its
 * Child Launch, so the backend always queues it as rapid, whatever its
 * `execution` says (backend/packages/nodes/plan-node.ts).
 */
export function effectiveExecution(node: Node): NodeExecution {
  if (isDeployNode(node)) {
    return NodeExecution.rapid;
  }
  return node.execution ?? NodeExecution.regular;
}

/** "<Mode>: <what it is for>", the hint of a Node's execution badge or tag. */
export function executionHint(node: Node): string {
  const execution = effectiveExecution(node);
  const hint = `${EXECUTION_LABELS[execution]}: ${EXECUTION_HINTS[execution]}`;
  return isDeployNode(node)
    ? `${hint} ${$localize`:@@hint.execution_deploy:A Deploy node always runs as rapid.`}`
    : hint;
}
