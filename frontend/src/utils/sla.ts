import { LaunchRun } from "src/models/launch-run";
import { SlaStats } from "src/models/project-stats";

/** The longest SLA a Project may have: 24 hours. */
export const MAX_SLA_SECONDS = 24 * 60 * 60;

/** An SLA as it was set, to the second: 45s, 2m, 1m 30s, 1h 5m. */
export function formatSla(seconds: number): string {
  const parts = [
    [Math.floor(seconds / 3600), "h"],
    [Math.floor((seconds % 3600) / 60), "m"],
    [seconds % 60, "s"],
  ] as const;
  return parts
    .filter(([value]) => value > 0)
    .map(([value, unit]) => `${value}${unit}`)
    .join(" ");
}

/**
 * The whole percent of Launches within the SLA, rounded down so that 100%
 * always means no breach; null without Launches.
 */
export function slaPercent({ launches, breaches }: SlaStats): number | null {
  return launches > 0
    ? Math.floor(((launches - breaches) * 100) / launches)
    : null;
}

/** "1 breach", "3 breaches". */
export function breachesLabel(count: number): string {
  return `${count} ${count === 1 ? "breach" : "breaches"}`;
}

/**
 * How far a Launch ran over the SLA, in milliseconds, or null when it kept it
 * or isn't judged: only Finished Launches of a Deploy are (#1180).
 */
export function overSlaMs(
  run: LaunchRun | null,
  slaSeconds: number | null | undefined,
): number | null {
  if (!run || !slaSeconds || run.status !== "done" || !run.deploy) {
    return null;
  }
  const over = run.durationMs - slaSeconds * 1000;
  return over > 0 ? over : null;
}
