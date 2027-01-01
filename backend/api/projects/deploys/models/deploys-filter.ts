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

export class DeploysFilter {
  // the Deploy's address, "<prefix>/<slug>" or "<slug>": its versions only
  @Matches(/^([^/\s]{1,40}\/)?[^/\s]{1,40}$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  deploy?: string;

  // the `_id` of the last version of the page before
  @Matches(/^[a-f0-9]{24}$/)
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

  constructor(defs: Partial<DeploysFilter> = {}) {
    assign(this, defs);
  }
}
