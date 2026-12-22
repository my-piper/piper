import { getLabel } from "utils/i18n";
import { STALLED_AT_START_AFTER } from "consts/launches";
import { isStalled } from "packages/launches/stalled";
import type {
  ActiveScope,
  RunningLaunch,
  UnstartedLaunch,
} from "packages/launches/live-state/live-state";

// Where the Launch gauges come from: the live state's indexes of running
// Launches and active scopes.
export type LaunchSource = {
  running(): Promise<RunningLaunch[]>;
  activeScopes(): Promise<ActiveScope[]>;
  unstarted(): Promise<UnstartedLaunch[]>;
};

/**
 * The Launches that have a job left in a node queue, whatever its state:
 * waiting, delayed or active. Null when a queue holds too many jobs to read,
 * so no job can be told missing.
 */
export type QueuedLaunches = () => Promise<Set<string> | null>;

/** What the gauges tell about a concurrency scope. */
export type ScopeGauges = {
  scope: string;
  maxConcurrent: number | null;
  waiting: number;
  // Launches stuck before their first Node started (see `stalledAtStart`)
  stalled: number;
};

export type PipelineRunning = {
  project: string;
  projectTitle: string;
  pipeline: string;
  running: number;
};

export type LaunchGauges = {
  running: number;
  byPipeline: PipelineRunning[];
  stalled: number;
  oldestRunningSeconds: number;
  scopes: ScopeGauges[];
  // Launches without a scope stuck before their first Node started
  unscopedStalled: number;
  // scoped Launches stuck before their first Node started in no scope's list
  // (see `unlisted`)
  scopeUnlisted: number;
};

// The Launch gauges at `now`. An indexed Launch runs until it is stalled: no
// sign of activity for LAUNCH_STALLED_GRACE_S past its active-until, the rule
// the Launch lists show (packages/launches/stalled.ts). The oldest running
// one counts only the running, so a stalled one doesn't hold the gauge up
// until its state expires.
export async function measureLaunches(
  source: LaunchSource,
  queuedLaunches: QueuedLaunches,
  now: number
): Promise<LaunchGauges> {
  const [launches, scopes, unstarted] = await Promise.all([
    source.running(),
    source.activeScopes(),
    source.unstarted(),
  ]);
  const alive = launches.filter((launch) => !isStalled(launch, now));
  const late = unstarted.filter(
    ({ launchedAt }) => now - launchedAt > STALLED_AT_START_AFTER
  );
  const lateScoped = late.filter(({ scoped }) => scoped);
  const started = new Set(launches.map(({ launch }) => launch));
  // a Launch without a scope is kicked at its launch (#1018)
  const jobless = await withoutJob(
    source,
    queuedLaunches,
    late.filter(({ launch, scoped }) => !scoped || started.has(launch))
  );

  const byPipeline = new Map<string, PipelineRunning>();
  for (const { project, projectTitle, pipeline } of alive) {
    const labels = {
      project: project ?? "",
      projectTitle: getLabel(projectTitle),
      pipeline: pipeline ?? "",
    };
    const key = JSON.stringify([labels.project, labels.pipeline]);
    const entry = byPipeline.get(key) ?? { ...labels, running: 0 };
    entry.running += 1;
    byPipeline.set(key, entry);
  }

  const oldest = alive.reduce(
    (min, { startedAt }) => Math.min(min, startedAt),
    now
  );
  return {
    running: alive.length,
    byPipeline: [...byPipeline.values()],
    stalled: launches.length - alive.length,
    oldestRunningSeconds: (now - oldest) / 1000,
    scopes: stalledAtStart(scopes, started, lateScoped, jobless),
    unscopedStalled: late.filter(
      ({ launch, scoped }) => !scoped && jobless.has(launch)
    ).length,
    scopeUnlisted: unlisted(scopes, lateScoped),
  };
}

// Which of the kicked Launches, no Node of which has started, have no job left
// in any node queue: nothing will start them. One whose job is still there only
// waits, which the queue gauges tell (#1053). The queues are read only when
// there is a Launch to look for. A job may start its Node and end between the
// two reads, so only a Launch still unstarted after them counts.
async function withoutJob(
  source: LaunchSource,
  queuedLaunches: QueuedLaunches,
  kicked: UnstartedLaunch[]
): Promise<Set<string>> {
  if (kicked.length === 0) {
    return new Set();
  }
  const queued = await queuedLaunches();
  if (queued === null) {
    return new Set();
  }
  const missing = kicked.filter(({ launch }) => !queued.has(launch));
  if (missing.length === 0) {
    return new Set();
  }
  const unstarted = new Set(
    (await source.unstarted()).map(({ launch }) => launch)
  );
  return new Set(
    missing.map(({ launch }) => launch).filter((id) => unstarted.has(id))
  );
}

// The scoped Launches stuck before their first Node started that are in no
// scope's list (#1064): dropped as lapsed and not joined again, so neither
// `piper_scope_stalled` nor `piper_scope_waiting` sees them (#978). A dropped
// Launch counts until its next `run_launch` pass joins it again.
function unlisted(scopes: ActiveScope[], lateScoped: UnstartedLaunch[]) {
  const listed = new Set(scopes.flatMap(({ launches }) => launches));
  return lateScoped.filter(({ launch }) => !listed.has(launch)).length;
}

// The scoped Launches stuck before their first Node started (#992): `late`,
// more than STALLED_AT_START_AFTER past their launch, and either started with
// no job left in a node queue (`jobless`, see `withoutJob`) or waiting in a scope with a free slot (their
// `run_launch` job never let them in). A Launch waiting in a full scope only
// queues. Started Launches hold a slot until they end (ADR 0029), stalled or
// not; a scope with no limit always has a free one.
function stalledAtStart(
  scopes: ActiveScope[],
  started: Set<string>,
  lateScoped: UnstartedLaunch[],
  jobless: Set<string>
): ScopeGauges[] {
  const late = new Set(lateScoped.map(({ launch }) => launch));
  return scopes.map(({ scope, maxConcurrent, waiting, launches: listed }) => {
    const running = listed.filter((id) => started.has(id)).length;
    const free = maxConcurrent === null || running < maxConcurrent;
    const stalled = listed.filter(
      (id) => late.has(id) && (started.has(id) ? jobless.has(id) : free)
    ).length;
    return { scope, maxConcurrent, waiting, stalled };
  });
}
