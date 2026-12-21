import { getLabel } from "utils/i18n";
import { DEFAULT_LANGUAGE } from "utils/locale";
import { SCOPE_STALLED_AFTER } from "consts/launches";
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
};

// The Launch gauges at `now`. An indexed Launch runs until it is stalled: no
// sign of activity for LAUNCH_STALLED_GRACE_S past its active-until, the rule
// the Launch lists show (packages/launches/stalled.ts). The oldest running
// one counts only the running, so a stalled one doesn't hold the gauge up
// until its state expires.
export async function measureLaunches(
  source: LaunchSource,
  now: number
): Promise<LaunchGauges> {
  const [launches, scopes, unstarted] = await Promise.all([
    source.running(),
    source.activeScopes(),
    source.unstarted(),
  ]);
  const alive = launches.filter((launch) => !isStalled(launch, now));

  const byPipeline = new Map<string, PipelineRunning>();
  for (const { project, projectTitle, pipeline } of alive) {
    const labels = {
      project: project ?? "",
      projectTitle: projectTitle
        ? (getLabel(projectTitle, DEFAULT_LANGUAGE) ?? "")
        : "",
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
    scopes: stalledAtStart(scopes, launches, unstarted, now),
  };
}

// The scoped Launches stuck before their first Node started (#992): more than
// SCOPE_STALLED_AFTER past their launch, and either started (their first
// `process-node` job never ran) or waiting in a scope with a free slot (their
// `run_launch` job never let them in). A Launch waiting in a full scope only
// queues. Started Launches hold a slot until they end (ADR 0029), stalled or
// not; a scope with no limit always has a free one.
function stalledAtStart(
  scopes: ActiveScope[],
  launches: RunningLaunch[],
  unstarted: UnstartedLaunch[],
  now: number
): ScopeGauges[] {
  const started = new Set(launches.map(({ launch }) => launch));
  const late = new Set(
    unstarted
      .filter(({ launchedAt }) => now - launchedAt > SCOPE_STALLED_AFTER)
      .map(({ launch }) => launch)
  );
  return scopes.map(({ scope, maxConcurrent, waiting, launches: listed }) => {
    const running = listed.filter((id) => started.has(id)).length;
    const free = maxConcurrent === null || running < maxConcurrent;
    const stalled = listed.filter(
      (id) => late.has(id) && (started.has(id) || free)
    ).length;
    return { scope, maxConcurrent, waiting, stalled };
  });
}
