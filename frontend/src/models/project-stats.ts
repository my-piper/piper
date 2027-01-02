import { Expose, Type } from "class-transformer";
import assign from "lodash/assign";
import "reflect-metadata";

// mirrors backend/models/project-stats.ts
// the last 24 hour slots or N calendar days, the current one included
export const STATS_PERIODS = ["24h", "3d", "7d", "30d", "90d"] as const;
export type StatsPeriod = (typeof STATS_PERIODS)[number];

// a period of hours is drawn per hour, a period of days per day
export function isHourly(period: StatsPeriod): boolean {
  return period.endsWith("h");
}

// its number of hours or days
export function spanOf(period: StatsPeriod): number {
  return Number.parseInt(period, 10);
}

/**
 * How the Finished Launches of a Project's Deploys did against its current SLA
 * over a period (#1180).
 */
export class SlaStats {
  // the SLA itself
  @Expose()
  @Type(() => Number)
  seconds: number;

  // the Launches judged by it
  @Expose()
  @Type(() => Number)
  launches: number = 0;

  // those that ran longer
  @Expose()
  @Type(() => Number)
  breaches: number = 0;
}

// a Launch that ran longer than its Project's SLA
export class SlaBreach {
  @Expose()
  @Type(() => String)
  launch: string;

  // "<prefix>/<slug>" of the Deploy it was started from
  @Expose()
  @Type(() => String)
  deploy: string;

  @Expose()
  @Type(() => Date)
  launchedAt: Date;

  @Expose()
  @Type(() => Number)
  durationMs: number;
}

export class RunsSummary {
  @Expose()
  @Type(() => Number)
  runs: number = 0;

  @Expose()
  @Type(() => Number)
  succeeded: number = 0;

  @Expose()
  @Type(() => Number)
  failed: number = 0;

  @Expose()
  @Type(() => Number)
  interrupted: number = 0;

  // 0..1, null without runs
  @Expose()
  @Type(() => Number)
  successRate: number | null = null;

  @Expose()
  @Type(() => Number)
  avgDurationMs: number | null = null;

  // approximate (t-digest), over the same runs as the average
  @Expose()
  @Type(() => Number)
  p95DurationMs: number | null = null;

  @Expose()
  @Type(() => Date)
  lastRunAt: Date | null = null;

  // null for a Project without an SLA
  @Expose()
  @Type(() => SlaStats)
  sla: SlaStats | null = null;
}

export class ProjectRunsSummary extends RunsSummary {
  @Expose()
  @Type(() => String)
  project: string;
}

export class DailyRuns {
  // yyyy-MM-dd
  @Expose()
  @Type(() => String)
  day: string;

  @Expose()
  @Type(() => Number)
  succeeded: number = 0;

  @Expose()
  @Type(() => Number)
  failed: number = 0;

  @Expose()
  @Type(() => Number)
  interrupted: number = 0;

  @Expose()
  @Type(() => Number)
  avgDurationMs: number | null = null;

  // launches over the Project's SLA; 0 without one
  @Expose()
  @Type(() => Number)
  slaBreaches: number = 0;

  constructor(defs: Partial<DailyRuns> = {}) {
    assign(this, defs);
  }

  get runs(): number {
    return this.succeeded + this.failed + this.interrupted;
  }
}

export class HourlyRuns {
  // the hour's first instant
  @Expose()
  @Type(() => Date)
  hour: Date;

  @Expose()
  @Type(() => Number)
  succeeded: number = 0;

  @Expose()
  @Type(() => Number)
  failed: number = 0;

  @Expose()
  @Type(() => Number)
  interrupted: number = 0;

  @Expose()
  @Type(() => Number)
  avgDurationMs: number | null = null;

  // launches over the Project's SLA; 0 without one
  @Expose()
  @Type(() => Number)
  slaBreaches: number = 0;

  constructor(defs: Partial<HourlyRuns> = {}) {
    assign(this, defs);
  }

  get runs(): number {
    return this.succeeded + this.failed + this.interrupted;
  }
}

export class NodeRunsStats {
  @Expose()
  @Type(() => String)
  node: string;

  @Expose()
  @Type(() => Number)
  runs: number = 0;

  @Expose()
  @Type(() => Number)
  failed: number = 0;

  @Expose()
  @Type(() => Number)
  avgDurationMs: number = 0;

  @Expose()
  @Type(() => Number)
  p95DurationMs: number = 0;

  @Expose()
  @Type(() => Number)
  avgWaitMs: number = 0;
}

export class ProjectStats extends RunsSummary {
  @Expose()
  @Type(() => String)
  period: StatsPeriod;

  @Expose()
  @Type(() => Number)
  p50DurationMs: number | null = null;

  @Expose()
  @Type(() => Number)
  maxDurationMs: number | null = null;

  @Expose()
  @Type(() => Number)
  avgQueuedMs: number | null = null;

  // per day for a period of days
  @Expose()
  @Type(() => DailyRuns)
  daily: DailyRuns[] = [];

  // per hour for a period of hours
  @Expose()
  @Type(() => HourlyRuns)
  hourly: HourlyRuns[] = [];

  @Expose()
  @Type(() => NodeRunsStats)
  nodes: NodeRunsStats[] = [];

  // the slowest Launches over the Project's SLA; none without one
  @Expose()
  @Type(() => SlaBreach)
  slaBreaches: SlaBreach[] = [];
}

// the Child Launches one node started over a period: a call of a Deploy
export class CallStats {
  // "<project>:<node>" of the calling node, the next step of a path
  @Expose()
  @Type(() => String)
  hop: string;

  @Expose()
  @Type(() => String)
  node: string;

  // "<prefix>/<slug>" of the Deploy it called last
  @Expose()
  @Type(() => String)
  deploy: string;

  @Expose()
  @Type(() => String)
  pipeline: string;

  @Expose()
  @Type(() => Number)
  calls: number = 0;

  @Expose()
  @Type(() => Number)
  succeeded: number = 0;

  @Expose()
  @Type(() => Number)
  failed: number = 0;

  @Expose()
  @Type(() => Number)
  interrupted: number = 0;

  @Expose()
  @Type(() => Number)
  avgDurationMs: number | null = null;

  @Expose()
  @Type(() => Number)
  p95DurationMs: number | null = null;

  @Expose()
  @Type(() => Number)
  avgQueuedMs: number | null = null;

  // the viewer can't open the called Project
  @Expose()
  @Type(() => Boolean)
  locked: boolean = false;
}

// one level of a Project's calls: the slowest nodes of the pipeline called
// at a path (none at the top level) and the calls made there
export class ProjectCalls {
  @Expose()
  @Type(() => String)
  period: StatsPeriod;

  @Expose()
  @Type(() => NodeRunsStats)
  nodes: NodeRunsStats[] = [];

  @Expose()
  @Type(() => CallStats)
  calls: CallStats[] = [];
}
