import { NodeExecution } from "enums/node-execution";
import {
  ExecutionSuggestion,
  ProjectSuggestions,
  SuggestionReason,
} from "models/project-suggestions";
import { User } from "models/user";
import { loadProject } from "packages/access";
import { isDeployNode } from "packages/nodes/deploy-node";
import { executionOf, SCRIPT_LIMITS_MS } from "packages/nodes/execution-limits";
import { loadLaunchSettings } from "packages/settings/launch-settings";
import { round, select, toNumber } from "./stats";

/** The days of calls the suggestions look at; fewer when Launches are kept for less. */
export const SUGGESTION_DAYS = 7;

// A timeout fails the whole Launch, so a few are enough to suggest more time
const MIN_TIMEOUTS = 2;
const MIN_TIMEOUT_SHARE = 0.01;
const MIN_CALLS_NEAR_LIMIT = 20;
const NEAR_LIMIT_SHARE = 0.8;

// A faster type can bring timeouts, so it needs more calls and a wide margin
const MIN_CALLS_FASTER = 100;
const FASTER_LIMIT_SHARE = 0.5;

const { rapid, regular, deferred, protracted } = NodeExecution;

const SLOWER: Partial<Record<NodeExecution, NodeExecution>> = {
  [rapid]: regular,
  [regular]: deferred,
  [deferred]: protracted,
};

// The fastest first. Never rapid: its queue is limited like the regular one,
// so it would only cut the script's time.
const FASTER: Partial<Record<NodeExecution, NodeExecution[]>> = {
  [deferred]: [regular],
  [protracted]: [regular, deferred],
};

const REASON_ORDER: SuggestionReason[] = ["timeouts", "near_limit", "fast"];

/** A Node's calls under one execution type. */
export type NodeCalls = {
  calls: number;
  // ended with a result or a repeat
  succeeded: number;
  timeouts: number;
  p95DurationMs: number;
  maxDurationMs: number;
};

type CallsRow = {
  node: string;
  type: string;
  calls: number | string;
  succeeded: number | string;
  timeouts: number | string;
  p95DurationMs: number | string | null;
  maxDurationMs: number | string;
};

/** The execution type that fits the calls better than `current`, if any. */
export function suggestExecution(
  current: NodeExecution,
  { calls, succeeded, timeouts, p95DurationMs, maxDurationMs }: NodeCalls
): { suggested: NodeExecution; reason: SuggestionReason } | null {
  const slower = SLOWER[current];
  if (slower) {
    if (timeouts >= MIN_TIMEOUTS && timeouts >= calls * MIN_TIMEOUT_SHARE) {
      return { suggested: slower, reason: "timeouts" };
    }
    if (
      succeeded + timeouts >= MIN_CALLS_NEAR_LIMIT &&
      p95DurationMs >= SCRIPT_LIMITS_MS[current] * NEAR_LIMIT_SHARE
    ) {
      return { suggested: slower, reason: "near_limit" };
    }
  }

  if (timeouts > 0 || succeeded < MIN_CALLS_FASTER) {
    return null;
  }
  const faster = FASTER[current]?.find(
    (type) => maxDurationMs <= SCRIPT_LIMITS_MS[type] * FASTER_LIMIT_SHARE
  );
  return faster ? { suggested: faster, reason: "fast" } : null;
}

// node_runs has a row per call of a script, which is what the time limit
// applies to; a node_executions row spans the waits between repeats too. A
// call that failed on its own says little about the time the script needs, so
// the p95 leaves it out. A Node without a type is recorded with an empty one.
async function listCalls(
  project: string,
  nodes: string[],
  days: number
): Promise<CallsRow[]> {
  return await select<CallsRow>(
    `SELECT node,
      if(execution = '', '${regular}', execution) AS type,
      count() AS calls,
      countIf(result IN ('done', 'repeat')) AS succeeded,
      countIf(result = 'timeout') AS timeouts,
      quantileTDigestIf(0.95)(durationMs, result IN ('done', 'repeat', 'timeout')) AS p95DurationMs,
      max(durationMs) AS maxDurationMs
    FROM node_runs
    WHERE project = {project: String}
      AND node IN {nodes: Array(String)}
      AND startedAt > now() - toIntervalDay({days: UInt16})
    GROUP BY node, type`,
    { project, nodes, days }
  );
}

/**
 * The Nodes of a Project the user may view whose execution type doesn't fit
 * how long their calls take, those that need more time first. Counts the calls
 * of every Launch, a Deploy's included, but only those made under the type the
 * Node has now, so a changed Node starts over. A Deploy Node runs no script.
 */
export async function getProjectSuggestions(
  currentUser: User,
  _id: string
): Promise<ProjectSuggestions> {
  const { pipeline } = await loadProject(currentUser, _id, "view", {
    pipeline: 1,
  });
  const { keepDays } = await loadLaunchSettings();
  const days = Math.min(SUGGESTION_DAYS, keepDays);

  const types = new Map<string, NodeExecution>();
  for (const [id, node] of pipeline?.nodes ?? []) {
    if (!isDeployNode(node)) {
      types.set(id, executionOf(node));
    }
  }
  if (types.size === 0) {
    return new ProjectSuggestions({ days });
  }

  const suggestions: ExecutionSuggestion[] = [];
  for (const row of await listCalls(_id, [...types.keys()], days)) {
    const current = types.get(row.node);
    if (!current || row.type !== current) {
      continue;
    }
    const calls: NodeCalls = {
      calls: toNumber(row.calls) ?? 0,
      succeeded: toNumber(row.succeeded) ?? 0,
      timeouts: toNumber(row.timeouts) ?? 0,
      p95DurationMs: round(row.p95DurationMs) ?? 0,
      maxDurationMs: toNumber(row.maxDurationMs) ?? 0,
    };
    const suggestion = suggestExecution(current, calls);
    if (!suggestion) {
      continue;
    }
    suggestions.push(
      new ExecutionSuggestion({
        node: row.node,
        current,
        ...suggestion,
        currentLimitMs: SCRIPT_LIMITS_MS[current],
        suggestedLimitMs: SCRIPT_LIMITS_MS[suggestion.suggested],
        calls: calls.calls,
        timeouts: calls.timeouts,
        p95DurationMs: calls.p95DurationMs,
        maxDurationMs: calls.maxDurationMs,
      })
    );
  }

  suggestions.sort(
    (a, b) =>
      REASON_ORDER.indexOf(a.reason) - REASON_ORDER.indexOf(b.reason) ||
      b.timeouts - a.timeouts ||
      b.calls - a.calls ||
      a.node.localeCompare(b.node)
  );
  return new ProjectSuggestions({ days, suggestions });
}
