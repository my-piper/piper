import {
  arrayTransformer,
  Expose,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  Transform,
  Type,
} from "utils/transform";
import { IsBoolean, IsString } from "class-validator";
import assign from "lodash/assign";

export class ProjectsFilter {
  @IsOptional()
  @IsString({ each: true })
  @Expose()
  @Transform(arrayTransformer<string>())
  tags: string[];

  @IsOptional()
  @IsString()
  @Expose()
  group: string;

  // projects outside any group, like files at the root of a folder tree
  @IsOptional()
  @IsBoolean()
  @Expose()
  @Transform(({ value }) =>
    value === "true" ? true : value === "false" ? false : value
  )
  ungrouped: boolean;

  // with Archived Projects, which the list leaves out otherwise (ADR 0042)
  @IsOptional()
  @IsBoolean()
  @Expose()
  @Transform(({ value }) =>
    value === "true" ? true : value === "false" ? false : value
  )
  archived: boolean;

  @IsOptional()
  @Expose()
  @Type(() => String)
  search: string;

  // a Team's ID, or "personal" for projects without a Team
  @IsOptional()
  @IsString()
  @Expose()
  @Type(() => String)
  team: string;

  @IsOptional()
  @Matches(/^[A-Za-z0-9]{26}$/)
  @Expose()
  @Type(() => String)
  cursor: string;

  // the page size; the service's default without it (ADR 0028)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  @Expose()
  @Type(() => Number)
  limit?: number;

  constructor(defs: Partial<ProjectsFilter> = {}) {
    assign(this, defs);
  }
}
