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

export class AssetsFilter {
  @Matches(/^[a-z0-9-]{5,30}$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  folder?: string;

  @IsEnum(["image", "archive", "audio", "video"])
  @IsOptional()
  @Expose()
  @Type(() => String)
  type?: "image" | "archive" | "audio" | "video";

  @Matches(/^[a-z0-9-]{5,30}$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  project?: string;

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

  constructor(defs: Partial<AssetsFilter> = {}) {
    assign(this, defs);
  }
}
