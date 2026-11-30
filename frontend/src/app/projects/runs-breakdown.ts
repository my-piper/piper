import { RunsSummary } from "src/models/project-stats";
import { formatRunDuration } from "src/pipes/run-duration";

/** The projects list's runs cell: interrupted runs count as failed. */
export type RunsBreakdown = {
  runs: number;
  succeeded: number;
  // errors and interrupted runs together
  failed: number;
  // whole percents of all runs, each rounded on its own
  succeededPercent: number;
  failedPercent: number;
  avgDurationMs: number | null;
  hint: string;
};

function percentOf(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

export function runsBreakdown(
  summary: RunsSummary,
  days: number,
): RunsBreakdown {
  const { runs, succeeded } = summary;
  const failed = summary.failed + summary.interrupted;
  const succeededPercent = percentOf(succeeded, runs);
  const failedPercent = percentOf(failed, runs);
  const duration = formatRunDuration(summary.avgDurationMs);

  const hint = $localize`:@@hint.project_runs_breakdown:${runs}:runs: runs in ${days}:days: days: ${succeeded}:succeeded: succeeded (${succeededPercent}:succeededPercent:%), ${failed}:failed: failed (${summary.failed}:errors: error, ${summary.interrupted}:interrupted: interrupted), avg ${duration}:duration:`;

  return {
    runs,
    succeeded,
    failed,
    succeededPercent,
    failedPercent,
    avgDurationMs: summary.avgDurationMs,
    hint,
  };
}
