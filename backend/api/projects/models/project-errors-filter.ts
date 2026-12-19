import { Expose, IsEnum, IsOptional } from "utils/transform";
import assign from "lodash/assign";
import { ERRORS_ORIGINS, ErrorsOrigin } from "models/error-groups";
import { STATS_PERIODS, StatsPeriod } from "models/project-stats";

export class ProjectErrorsFilter {
  // one of the Stats periods, "24h" without it
  @IsOptional()
  @IsEnum(STATS_PERIODS)
  @Expose()
  period?: StatsPeriod;

  // all failed Launches, top-level ones ("direct") or Child Launches
  // ("called"), as the launches list's `?origin=`; "all" without it
  @IsOptional()
  @IsEnum(ERRORS_ORIGINS)
  @Expose()
  origin?: ErrorsOrigin;

  constructor(defs: Partial<ProjectErrorsFilter> = {}) {
    assign(this, defs);
  }
}
