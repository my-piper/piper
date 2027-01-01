import { queues } from "app/queues";
import { createLogger } from "utils/logger";
import random from "lodash/random";
import { Launch } from "models/launch";
import { RunScope } from "models/run-scope";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import { liveState, ScopeLimitChange } from "./live-state";

const logger = createLogger("launch-scope");

// how long a waiting Launch waits before it looks again by itself: a freed
// slot wakes it sooner, so this only catches one a wake missed (ADR 0031)
const WAITING_DELAY = 60_000;
// The delays of a run_launch job planned before ADR 0031, whose id no freed
// slot can find, so it keeps looking often. Remove once none is left.
// how long a Launch that has a place in the scope waits before it looks again
const QUEUED_DELAY = 5000;
// how long a Launch queued past the part of the scope it reads waits
const UNQUEUED_DELAY = 10000;

/**
 * The id of a Launch's run_launch job: one per Launch, so a freed slot in its
 * scope finds the job to wake it (ADR 0031).
 */
export function runLaunchJobId(launch: string): string {
  return `run-${launch}`;
}

/**
 * A scope's limit now: the one its newest Launch set (ADR 0032), or, when none
 * is set, the Launch's own from its launch. 0 (or less) is unlimited.
 */
async function currentLimit({ id, maxConcurrent }: RunScope): Promise<number> {
  return (await liveState.scopeLimit(id)) ?? maxConcurrent;
}

/**
 * A Launch's turn in its concurrency scope: how many milliseconds it still
 * waits before it may start, or 0 when it may start now. Only the first
 * `maxConcurrent` live Launches of the scope run, by the scope's current
 * limit, not the one the Launch was launched with (ADR 0032). A started
 * Launch keeps its place until it ends; one that has not started keeps it by
 * its heartbeat, and ended or lapsed ones leave the scope on the way
 * (ADR 0029). A waiting Launch the scope dropped joins it again at its end, so
 * it never waits outside it.
 *
 * A Launch whose job a freed slot can wake (`wakeable`) waits long, and the
 * Launches whose turn came because this read dropped others are woken
 * (ADR 0031).
 */
export async function turnInScope(
  launch: string,
  scope: RunScope,
  { wakeable = true }: { wakeable?: boolean } = {}
): Promise<number> {
  const maxConcurrent = await currentLimit(scope);
  logger.debug(`Max concurrent is ${maxConcurrent}`);
  if (!(maxConcurrent > 0)) {
    return 0;
  }

  const { waiting, live, unstarted, dropped } = await readScope(
    scope.id,
    maxConcurrent
  );
  if (dropped.ended + dropped.lapsed > 0) {
    await wakeTurns(scope.id, maxConcurrent, live, unstarted, launch);
  }
  if (waiting === 0) {
    // it takes its place before it starts, so the scope counts it
    logger.debug(`Queue scope ${scope.id} is empty`);
    await rejoin(launch, scope);
    return 0;
  }

  logger.debug(`Live in scope ${scope.id}: ${live.join(" | ")}`);
  const position = live.indexOf(launch);
  if (position === -1) {
    if (await rejoin(launch, scope)) {
      return waitFor(wakeable, QUEUED_DELAY + random(1000, 3000));
    }
    logger.debug("Waiting in scope queue");
    return waitFor(wakeable, UNQUEUED_DELAY);
  }

  logger.debug(`Position in queue ${position}`);
  return position >= maxConcurrent
    ? waitFor(wakeable, QUEUED_DELAY + random(1000, 3000))
    : 0;
}

// how long a waiting Launch waits: long when a freed slot can wake it
function waitFor(wakeable: boolean, legacy: number): number {
  return wakeable ? WAITING_DELAY + random(0, 5000) : legacy;
}

// the part of the scope a Launch's turn depends on under a limit, the whole
// scope when it is unlimited, with the ended and lapsed Launches it dropped on
// the way
async function readScope(id: string, maxConcurrent: number) {
  const count = maxConcurrent > 0 ? Math.ceil(maxConcurrent * 1.75) : -1;
  logger.debug(`Retrieve ${count} launches from scope ${id}`);
  const read = await liveState.scopeQueue(id, count);
  for (const reason of ["ended", "lapsed"] as const) {
    if (read.dropped[reason] > 0) {
      logger.warn(
        `Scope ${id} dropped ${read.dropped[reason]} ${reason} launches`
      );
      workerMetrics.observeScopeDropped(reason, read.dropped[reason]);
    }
  }
  return read;
}

// wakes the waiting Launches among the first `maxConcurrent` live ones of the
// scope (all of them when it is unlimited), but `except`, the Launch that is
// reading its own turn
async function wakeTurns(
  id: string,
  maxConcurrent: number,
  live: string[],
  unstarted: Set<string>,
  except?: string
): Promise<void> {
  const due = live
    .slice(0, maxConcurrent > 0 ? maxConcurrent : live.length)
    .filter((launch) => unstarted.has(launch) && launch !== except);
  if (due.length > 0) {
    logger.debug(`Wake ${due.join(" | ")} in scope ${id}`);
    await Promise.all(due.map(wake));
  }
}

// A waiting Launch's turn may have come: its run_launch job runs now, ahead
// of other re-checks. Its mark tells a pass of it that is running now, whose
// job is not delayed yet, to run again (jobs/run-launch).
async function wake(launch: string): Promise<void> {
  await liveState.wake(launch);
  const job = await queues.launches.run.getJob(runLaunchJobId(launch));
  if (!job) {
    return;
  }
  try {
    await job.changePriority({ priority: 0 });
    await job.promote();
  } catch (err) {
    // not delayed: it runs now or is due already
    logger.debug(`Run job of launch ${launch} is not delayed: ${err}`);
  }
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

/**
 * An ended Launch gives its place in the scope to the next one, which it
 * wakes (ADR 0031); one that left before wakes none. It never throws: the
 * scope drops an ended Launch on its next read (ADR 0029), and after a failed
 * wake the next Launch looks again by itself.
 */
export async function leaveScope({ _id, scope }: Launch): Promise<void> {
  if (!scope) {
    return;
  }
  try {
    if (!(await liveState.leaveScope(scope.id, _id))) {
      return;
    }
    logger.info(`Launch ${_id} left scope ${scope.id}`);
    const maxConcurrent = await currentLimit(scope);
    if (!(maxConcurrent > 0)) {
      return;
    }
    const { live, unstarted } = await readScope(scope.id, maxConcurrent);
    await wakeTurns(scope.id, maxConcurrent, live, unstarted);
  } catch (err) {
    logger.warn(
      `Launch ${_id} could not give its place in scope ${scope.id}: ${err}`
    );
  }
}

/**
 * A raised scope limit, by a new Launch (ADR 0032) or a saved Project Scope
 * (ADR 0034), wakes the waiting Launches that fit in it now, but `except`, the
 * Launch that raised it; a lower limit only holds new starts back, and a
 * running Launch keeps its slot. A scope that had no limit set may hold
 * Launches waiting by their own, so it counts as raised. A failed wake only
 * leaves them to look again by themselves.
 */
export async function scopeLimitSet(
  scope: string,
  { from, to }: ScopeLimitChange,
  except?: string
): Promise<void> {
  if (!raises(from, to)) {
    return;
  }
  try {
    const { live, unstarted } = await readScope(scope, to);
    await wakeTurns(scope, to, live, unstarted, except);
  } catch (err) {
    logger.warn(`Could not wake the launches of scope ${scope}: ${err}`);
  }
}

// whether a limit raises the one before: a higher one, or unlimited after a
// limited one
function raises(from: number | null, to: number): boolean {
  if (from === null) {
    return true;
  }
  if (!(from > 0)) {
    return false;
  }
  return !(to > 0) || to > from;
}
