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

export class PipelineMessagesFilter {
  @Matches(/^[a-z0-9]{10}$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  launch?: string;

  @Matches(/^[a-z0-9-]{5,30}$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  project?: string;

  // opaque, the `cursor` of a listed message; the service decodes it
  @Matches(/^[A-Za-z0-9_-]{1,32}$/)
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

  constructor(defs: Partial<PipelineMessagesFilter> = {}) {
    assign(this, defs);
  }
}
