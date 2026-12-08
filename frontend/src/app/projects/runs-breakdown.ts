import { RunsSummary } from "src/models/project-stats";
import { formatRunDuration } from "src/pipes/run-duration";

/** The projects list's runs cell over the last 24 hours: interrupted runs count as failed. */
export type RunsBreakdown = {
  runs: number;
  succeeded: number;
  // errors and interrupted runs together
  failed: number;
  errors: number;
  interrupted: number;
  // whole percents of all runs, each rounded on its own
  succeededPercent: number;
  failedPercent: number;
  avgDurationMs: number | null;
  hint: string;
};

function percentOf(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

export function runsBreakdown(summary: RunsSummary): RunsBreakdown {
  const { runs, succeeded } = summary;
  const failed = summary.failed + summary.interrupted;
  const succeededPercent = percentOf(succeeded, runs);
  const failedPercent = percentOf(failed, runs);
  const duration = formatRunDuration(summary.avgDurationMs);

  const hint = $localize`:@@hint.project_runs_breakdown:${runs}:runs: runs in the last 24 hours: ${succeeded}:succeeded: succeeded (${succeededPercent}:succeededPercent:%), ${failed}:failed: failed (${summary.failed}:errors: error, ${summary.interrupted}:interrupted: interrupted), avg ${duration}:duration:`;

  return {
    runs,
    succeeded,
    failed,
    errors: summary.failed,
    interrupted: summary.interrupted,
    succeededPercent,
    failedPercent,
    avgDurationMs: summary.avgDurationMs,
    hint,
  };
}
