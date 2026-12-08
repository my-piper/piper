import { Expose, IsOptional, MaxLength, Type } from "utils/transform";
import { IsInt, IsString, Min } from "class-validator";
import assign from "lodash/assign";
import { ProjectTeam } from "./project";

export class ProjectSettings {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Expose()
  group: string | null;

  /** Left out keeps the Team, `null` makes the project personal. */
  @Expose()
  @Type(() => ProjectTeam)
  team?: ProjectTeam | null;

  /**
   * How many versions each Deploy address of the Project keeps (#786): its
   * current one and the newest others. Left out keeps the setting, `null`
   * keeps all versions.
   */
  @IsOptional()
  @IsInt()
  @Min(2)
  @Expose()
  keepDeploys?: number | null;

  constructor(defs: Partial<ProjectSettings> = {}) {
    assign(this, defs);
  }
}
