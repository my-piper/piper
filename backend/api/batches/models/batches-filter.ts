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

export class BatchesFilter {
  // the `_id` of the last Batch of the page before
  @Matches(/^[\w-]{1,64}$/)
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

  constructor(defs: Partial<BatchesFilter> = {}) {
    assign(this, defs);
  }
}
