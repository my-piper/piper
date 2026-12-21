import { Expose, Type } from "class-transformer";
import assign from "lodash/assign";
import "reflect-metadata";

export class DeployConfig {
  @Expose()
  @Type(() => String)
  prefix!: string;

  @Expose()
  @Type(() => String)
  slug!: string;

  constructor(defs: Partial<DeployConfig> = {}) {
    assign(this, defs);
  }
}
