import {
  Expose,
  IsOptional,
  MaxLength,
  Type,
} from "core-kit/packages/transform";
import { IsString } from "class-validator";
import assign from "lodash/assign";
import { ProjectTeam } from "models/project";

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

  constructor(defs: Partial<ProjectSettings> = {}) {
    assign(this, defs);
  }
}
