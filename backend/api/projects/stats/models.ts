import {
  arrayTransformer,
  Expose,
  IsEnum,
  IsOptional,
  Transform,
} from "core-kit/packages/transform";
import { ArrayMaxSize, IsString, Matches } from "class-validator";
import assign from "lodash/assign";
import { STATS_PERIODS, StatsPeriod } from "models/project-stats";
import { MAX_CHILD_DEPTH } from "packages/launches/child-launches";

const toPeriod = ({ value }: { value: unknown }) =>
  value === undefined ? value : Number(value);

export class ProjectStatsFilter {
  @IsOptional()
  @IsEnum(STATS_PERIODS)
  @Expose()
  @Transform(toPeriod)
  days?: StatsPeriod;

  constructor(defs: Partial<ProjectStatsFilter> = {}) {
    assign(this, defs);
  }
}

// a page of the projects list
export class ProjectsStatsFilter extends ProjectStatsFilter {
  @IsOptional()
  @IsString({ each: true })
  @ArrayMaxSize(100)
  @Expose()
  @Transform(arrayTransformer<string>())
  projects?: string[];

  constructor(defs: Partial<ProjectsStatsFilter> = {}) {
    super();
    assign(this, defs);
  }
}

// a level of a Project's calls: "<project>:<node>" hops from one of its nodes
export class ProjectCallsFilter extends ProjectStatsFilter {
  @IsOptional()
  @IsString({ each: true })
  @Matches(/^[^:]+:.+$/, { each: true })
  @ArrayMaxSize(MAX_CHILD_DEPTH)
  @Expose()
  @Transform(arrayTransformer<string>())
  path?: string[];

  constructor(defs: Partial<ProjectCallsFilter> = {}) {
    super();
    assign(this, defs);
  }
}
