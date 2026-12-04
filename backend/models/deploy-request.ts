import { Expose, IsString, Length, Transform } from "utils/transform";
import assign from "lodash/assign";
import { DeployConfig } from "./deploy-config";

/**
 * The body of a deploy: the Deploy Config, which the Pipeline keeps, and what
 * this deploy changes, which only the Deploy keeps.
 */
export class DeployRequest extends DeployConfig {
  // no `@Type(() => String)`: it would turn `{}` into "[object Object]";
  // Length counts characters as the frontend does, not UTF-16 units
  @IsString()
  @Length(10, 1000)
  @Expose()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value
  )
  whatIsChanged!: string;

  constructor(defs: Partial<DeployRequest> = {}) {
    super();
    assign(this, defs);
  }
}
