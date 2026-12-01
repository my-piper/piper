import { Expose, Transform } from "utils/transform";
import { ArrayMaxSize, IsString, Matches } from "class-validator";
import assign from "lodash/assign";
import { MAX_STATUS_IDS } from "packages/launches/launch-status";

// "a,b,c" as the list of Launch ids, without empty ones; none when unset
const toIds = ({ value }: { value: unknown }) =>
  value === undefined
    ? []
    : typeof value === "string"
      ? value.split(",").filter(Boolean)
      : value;

export class LaunchStatusesQuery {
  @IsString({ each: true })
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, { each: true })
  @ArrayMaxSize(MAX_STATUS_IDS)
  @Expose()
  @Transform(toIds)
  ids: string[] = [];

  constructor(defs: Partial<LaunchStatusesQuery> = {}) {
    assign(this, defs);
  }
}
