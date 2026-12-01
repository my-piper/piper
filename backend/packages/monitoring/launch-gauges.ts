import { getLabel } from "utils/i18n";
import { DEFAULT_LANGUAGE } from "utils/locale";
import { isStalled } from "packages/launches/stalled";
import type {
  ActiveScope,
  RunningLaunch,
} from "packages/launches/live-state/live-state";

// Where the Launch gauges come from: the live state's indexes of running
// Launches and active scopes.
export type LaunchSource = {
  running(): Promise<RunningLaunch[]>;
  activeScopes(): Promise<ActiveScope[]>;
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
  scopes: ActiveScope[];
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
  const [launches, scopes] = await Promise.all([
    source.running(),
    source.activeScopes(),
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
    scopes,
  };
}
