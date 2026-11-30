import { getLabel } from "core-kit/packages/i18n";
import { DEFAULT_LANGUAGE } from "core-kit/packages/locale";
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
  zombie: number;
  oldestRunningSeconds: number;
  scopes: ActiveScope[];
};

// The Launch gauges at `now`. A running Launch has a heartbeat; an indexed
// one without it is a zombie. The oldest running one counts only the alive,
// so a zombie doesn't hold the gauge up until its state expires.
export async function measureLaunches(
  source: LaunchSource,
  now: number
): Promise<LaunchGauges> {
  const [launches, scopes] = await Promise.all([
    source.running(),
    source.activeScopes(),
  ]);
  const alive = launches.filter((launch) => launch.alive);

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
    zombie: launches.length - alive.length,
    oldestRunningSeconds: (now - oldest) / 1000,
    scopes,
  };
}
