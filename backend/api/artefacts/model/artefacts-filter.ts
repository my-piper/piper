import {
  Expose,
  IsEnum,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  Type,
} from "utils/transform";
import assign from "lodash/assign";

export class ArtefactsFilter {
  @IsEnum(["image", "image[]", "archive", "audio", "video"])
  @IsOptional()
  @Expose()
  @Type(() => String)
  type?: string;

  @Matches(/^[a-z0-9-]{5,30}$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  project?: string;

  @Matches(/^[a-z0-9-]{5,30}$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  launch?: string;

  @Matches(/^[a-z0-9_-]{5,60}$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  node?: string;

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

  constructor(defs: Partial<ArtefactsFilter> = {}) {
    assign(this, defs);
  }
}
