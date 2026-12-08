import { Expose, IsOptional, Matches, Type } from "utils/transform";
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

  constructor(defs: Partial<DeploysFilter> = {}) {
    assign(this, defs);
  }
}
