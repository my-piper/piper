import { Expose, Type } from "utils/transform";

/** The body of `PATCH /api/me`: the fields a user changes on their own. */
export class UpdateMeRequest {
  /** The display name; checked against the user schema. */
  @Expose()
  @Type(() => String)
  name!: string;
}
