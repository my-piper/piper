import {
  Expose,
  IsOptional,
  Matches,
  Transform,
  Type,
} from "core-kit/packages/transform";
import { ArrayMaxSize, IsNotEmpty, IsString } from "class-validator";
import assign from "lodash/assign";

/** The most user IDs one `GET /api/users?ids=` asks for. */
export const USERS_IDS_MAX = 100;

// `ids=a,b,c`; a repeated `ids` parameter arrives as an array already
const toIds = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.split(",") : value;

export class UsersFilter {
  @IsOptional()
  @Expose()
  @Type(() => String)
  search: string;

  @IsOptional()
  @Matches(/^[A-Za-z0-9]{26}$/)
  @Expose()
  @Type(() => String)
  cursor: string;

  // just these users, without paging
  @IsOptional()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @ArrayMaxSize(USERS_IDS_MAX)
  @Expose()
  @Transform(toIds)
  ids: string[];

  constructor(defs: Partial<UsersFilter> = {}) {
    assign(this, defs);
  }
}
