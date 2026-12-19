import { startOfDay, startOfHour, subDays, subHours } from "date-fns";
import { StatsPeriod } from "models/project-stats";

// A period is a span of hour slots ("24h") or of calendar days ("7d"); both
// end with the current one, which is still running. Its length goes to
// ClickHouse as the {span: UInt16} parameter.

export function hourly(period: StatsPeriod): boolean {
  return period.endsWith("h");
}

export function periodParams(period: StatsPeriod): { span: number } {
  return { span: Number.parseInt(period, 10) };
}

// the period's first instant, in the ClickHouse server's time zone
function since(period: StatsPeriod): string {
  return hourly(period)
    ? `toStartOfHour(now()) - toIntervalHour({span: UInt16} - 1)`
    : `toDateTime(today() - ({span: UInt16} - 1))`;
}

/** Rows of `column` inside the period. */
export function periodFilter(
  period: StatsPeriod,
  column = "launchedAt"
): string {
  return `${column} >= ${since(period)}`;
}

// node_executions are counted over the last N×24 hours for a period of days,
// not calendar days like the runs: a gap the stats page has always had
export function executionsFilter(period: StatsPeriod): string {
  return hourly(period)
    ? periodFilter(period, "startedAt")
    : `startedAt > now() - toIntervalDay({span: UInt16})`;
}

/** The days a period covers: one for a period of hours. */
export function periodDays(period: StatsPeriod): number {
  return hourly(period) ? 1 : periodParams(period).span;
}

/**
 * The period's first instant, in this process's time zone: the start of the
 * hour (23 hours before the current one for "24h") or of the day, as
 * `periodFilter` counts it in ClickHouse.
 */
export function periodStart(period: StatsPeriod, now = new Date()): Date {
  const { span } = periodParams(period);
  return hourly(period)
    ? subHours(startOfHour(now), span - 1)
    : subDays(startOfDay(now), span - 1);
}
