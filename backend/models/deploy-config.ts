import { Expose, IsOptional, Matches, Type } from "utils/transform";
import assign from "lodash/assign";

export class DeployConfig {
  @IsOptional()
  @Matches(/^[a-z0-9_.-]{3,15}$/)
  @Expose()
  @Type(() => String)
  prefix!: string;

  @Expose()
  @Matches(/^[a-z0-9\-_]{5,40}$/)
  @Type(() => String)
  slug!: string;

  constructor(defs: Partial<DeployConfig> = {}) {
    assign(this, defs);
  }
}
