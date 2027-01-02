import { Expose, IsOptional, MaxLength, Type } from "utils/transform";
import { IsInt, IsString, Max, Min } from "class-validator";
import assign from "lodash/assign";
import { ProjectTeam } from "./project";

/** The longest SLA a Project may have: 24 hours. */
export const MAX_SLA_SECONDS = 24 * 60 * 60;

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

  /**
   * The Project's SLA (#1180): the longest a Launch of its Deploys should run.
   * Left out keeps the setting, `null` removes it.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_SLA_SECONDS)
  @Expose()
  slaSeconds?: number | null;

  constructor(defs: Partial<ProjectSettings> = {}) {
    assign(this, defs);
  }
}
