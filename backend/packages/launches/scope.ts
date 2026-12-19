import { createLogger } from "utils/logger";
import random from "lodash/random";
import { Launch } from "models/launch";
import { RunScope } from "models/run-scope";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import { liveState } from "./live-state";

const logger = createLogger("launch-scope");

// how long a Launch that has a place in the scope waits before it looks again
const QUEUED_DELAY = 5000;
// how long a Launch queued past the part of the scope it reads waits
const UNQUEUED_DELAY = 10000;

/**
 * A Launch's turn in its concurrency scope: how many milliseconds it still
 * waits before it may start, or 0 when it may start now. Only the first
 * `maxConcurrent` live Launches of the scope run. A started Launch keeps its
 * place until it ends; one that has not started keeps it by its heartbeat, and
 * ended or lapsed ones leave the scope on the way (ADR 0029). A waiting Launch
 * the scope dropped joins it again at its end, so it never waits outside it.
 */
export async function turnInScope(
  launch: string,
  scope: RunScope
): Promise<number> {
  const { id, maxConcurrent } = scope;
  logger.debug(`Max concurrent is ${maxConcurrent}`);
  if (!(maxConcurrent > 0)) {
    return 0;
  }

  const count = Math.ceil(maxConcurrent * 1.75);
  logger.debug(`Retrieve ${count} launches from scope ${id}`);
  const { waiting, live, dropped } = await liveState.scopeQueue(
    id,
    count,
    maxConcurrent
  );
  for (const reason of ["ended", "lapsed"] as const) {
    if (dropped[reason] > 0) {
      logger.warn(`Scope ${id} dropped ${dropped[reason]} ${reason} launches`);
      workerMetrics.observeScopeDropped(reason, dropped[reason]);
    }
  }
  if (waiting === 0) {
    // it takes its place before it starts, so the scope counts it
    logger.debug(`Queue scope ${id} is empty`);
    await rejoin(launch, scope);
    return 0;
  }

  logger.debug(`Live in scope ${id}: ${live.join(" | ")}`);
  const position = live.indexOf(launch);
  if (position === -1) {
    if (await rejoin(launch, scope)) {
      return QUEUED_DELAY + random(1000, 3000);
    }
    logger.debug("Waiting in scope queue");
    return UNQUEUED_DELAY;
  }

  logger.debug(`Position in queue ${position}`);
  return position >= maxConcurrent ? QUEUED_DELAY + random(1000, 3000) : 0;
}

// a waiting Launch the scope dropped joins it again at its end; true when it
// did
async function rejoin(launch: string, scope: RunScope): Promise<boolean> {
  if (!(await liveState.rejoinScope(launch, scope))) {
    return false;
  }
  logger.warn(`Launch ${launch} was not in scope ${scope.id}; it joined again`);
  workerMetrics.observeScopeRejoined(scope.id);
  return true;
}

/** A finished Launch gives its place in the scope to the next one. */
export async function leaveScope({ _id, scope }: Launch): Promise<void> {
  if (scope) {
    logger.info(`Remove launch ${_id} from scope ${scope.id}`);
    await liveState.leaveScope(scope.id, _id);
  }
}
