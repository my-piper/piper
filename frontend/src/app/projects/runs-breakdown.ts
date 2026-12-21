import { RunsSummary } from "src/models/project-stats";
import { formatRunDuration } from "src/pipes/run-duration";

/**
 * The projects list's runs cell over the last 24 hours. Errors and interrupted
 * runs stay apart: the Errors tab counts only errors, and a Child Launch is
 * interrupted when its caller fails (#1043).
 */
export type RunsBreakdown = {
  runs: number;
  succeeded: number;
  errors: number;
  interrupted: number;
  // whole percents of all runs, each rounded on its own
  succeededPercent: number;
  errorsPercent: number;
  interruptedPercent: number;
  avgDurationMs: number | null;
  p95DurationMs: number | null;
  hint: string;
};

function percentOf(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

export function runsBreakdown(summary: RunsSummary): RunsBreakdown {
  const { runs, succeeded, interrupted } = summary;
  const errors = summary.failed;
  const succeededPercent = percentOf(succeeded, runs);
  const errorsPercent = percentOf(errors, runs);
  const interruptedPercent = percentOf(interrupted, runs);
  const avg = formatRunDuration(summary.avgDurationMs);
  const p95 = formatRunDuration(summary.p95DurationMs);

  const hint = `${runs} runs in the last 24 hours: ${succeeded} succeeded (${succeededPercent}%), ${errors} errors (${errorsPercent}%), ${interrupted} interrupted (${interruptedPercent}%), avg ${avg}, p95 ${p95}`;

  return {
    runs,
    succeeded,
    errors,
    interrupted,
    succeededPercent,
    errorsPercent,
    interruptedPercent,
    avgDurationMs: summary.avgDurationMs,
    p95DurationMs: summary.p95DurationMs,
    hint,
  };
}
