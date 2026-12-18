import {
  Expose,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  Type,
} from "utils/transform";
import assign from "lodash/assign";

export class DraftsFilter {
  // the `_id` of the last Draft of the page before: its address,
  // "<prefix>/<slug>" or "<slug>"
  @Matches(/^([^/\s]{1,40}\/)?[^/\s]{1,40}$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  cursor?: string;

  // the page size; the service's default without it (ADR 0028)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  @Expose()
  @Type(() => Number)
  limit?: number;

  constructor(defs: Partial<DraftsFilter> = {}) {
    assign(this, defs);
  }
}
