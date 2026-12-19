import { Expose, Type } from "utils/transform";
import assign from "lodash/assign";

// the last 24 hour slots or N calendar days, the current one included
export const STATS_PERIODS = ["24h", "3d", "7d", "30d", "90d"] as const;
export type StatsPeriod = (typeof STATS_PERIODS)[number];

// launch outcomes over a period, shared by the project page and the projects list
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

  // share of succeeded runs, 0..1; null without runs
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

  constructor(defs: Partial<RunsSummary> = {}) {
    assign(this, defs);
  }
}

export class ProjectRunsSummary extends RunsSummary {
  @Expose()
  @Type(() => String)
  project: string;

  constructor(defs: Partial<ProjectRunsSummary> = {}) {
    super();
    assign(this, defs);
  }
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

  constructor(defs: Partial<DailyRuns> = {}) {
    assign(this, defs);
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

  constructor(defs: Partial<HourlyRuns> = {}) {
    assign(this, defs);
  }
}

export class NodeRunsStats {
  @Expose()
  @Type(() => String)
  node: string;

  @Expose()
  @Type(() => Number)
  runs: number = 0;

  // runs ended by an error, a timeout or the memory limit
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

  constructor(defs: Partial<NodeRunsStats> = {}) {
    assign(this, defs);
  }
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

  constructor(defs: Partial<ProjectStats> = {}) {
    super();
    assign(this, defs);
  }
}

// the Child Launches one node started over a period: a call of a Deploy
export class CallStats {
  // "<project>:<node>" of the calling node: appended to the path, it expands
  // this call into the called pipeline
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

  // the called pipeline's name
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

  // approximate
  @Expose()
  @Type(() => Number)
  p95DurationMs: number | null = null;

  // before the called pipeline started, in its Deploy's scope
  @Expose()
  @Type(() => Number)
  avgQueuedMs: number | null = null;

  // the viewer may not open the called Project, so the call can't expand
  @Expose()
  @Type(() => Boolean)
  locked: boolean = false;

  constructor(defs: Partial<CallStats> = {}) {
    assign(this, defs);
  }
}

// one level of a Project's calls: the calls made at a path, and the slowest
// nodes of the pipeline called there (none at the top level)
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

  constructor(defs: Partial<ProjectCalls> = {}) {
    assign(this, defs);
  }
}
