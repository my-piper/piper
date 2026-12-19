import {
  Expose,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  Type,
} from "utils/transform";
import { IsIn, IsISO8601, IsString, MaxLength } from "class-validator";
import { ERROR_KINDS, ErrorKind } from "types/errors";
import { SIGNATURE_LIMIT } from "packages/launches/error-signature";
import { LaunchStatusValue } from "models/launch-status";
import assign from "lodash/assign";

export class LaunchesFilter {
  // a Launch's id for its Child Launches, "null" for top-level Launches,
  // "child" for any Child Launch or "any" for both
  @Matches(/^(null|any|child|[a-z0-9]{5,10})$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  parent?: string;

  // the parent's node that started them, with `parent`
  @Matches(/^\S{1,100}$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  parentNode?: string;

  // the Deploy's address, "<prefix>/<slug>" or "<slug>": its calls, top-level
  // and Child Launches together unless `parent` says otherwise
  @Matches(/^([^/\s]{1,40}\/)?[^/\s]{1,40}$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  deploy?: string;

  @Matches(/^[a-z0-9-]{5,30}$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  project?: string;

  // only the Launches with this status
  @Matches(/^(running|stalled|done|error|interrupted)$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  status?: LaunchStatusValue;

  // only the Launches with a failure of this Node, "" for one with no Node
  // (an Error Group's `node`, #994)
  @Matches(/^\S{0,100}$/)
  @IsOptional()
  @Expose()
  @Type(() => String)
  failedNode?: string;

  // only the Launches with a failure of this Error Signature, of
  // `failedNode` when given
  @MaxLength(SIGNATURE_LIMIT)
  @IsString()
  @IsOptional()
  @Expose()
  @Type(() => String)
  signature?: string;

  // only the Launches with a failure of this kind, of `failedNode` and
  // `signature` when given
  @IsIn(ERROR_KINDS)
  @IsOptional()
  @Expose()
  @Type(() => String)
  kind?: ErrorKind;

  // only the Launches started at or after this time (ISO 8601)
  @IsISO8601({ strict: true })
  @IsOptional()
  @Expose()
  @Type(() => String)
  since?: string;

  @IsOptional()
  @Matches(/^[A-Za-z0-9]{26}$/)
  @Expose()
  @Type(() => String)
  cursor: string;

  // the page size; the service's default without it
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  @Expose()
  @Type(() => Number)
  limit?: number;

  constructor(defs: Partial<LaunchesFilter> = {}) {
    assign(this, defs);
  }
}
