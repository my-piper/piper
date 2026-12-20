import { Expose, Type } from "class-transformer";
import assign from "lodash/assign";
import { User } from "./user";

/**
 * A named set of users that share Projects (ADR 0012): its members use them,
 * its viewers only read them (ADR 0030); only admins manage it.
 */
export class Team {
  @Expose()
  @Type(() => String)
  _id!: string;

  @Expose()
  @Type(() => String)
  name!: string;

  /** User IDs. */
  @Expose()
  @Type(() => String)
  members!: string[];

  /** User IDs; missing on a Team saved before viewers existed. */
  @Expose()
  @Type(() => String)
  viewers?: string[];

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => User)
  createdBy!: User;

  constructor(defs: Partial<Team> = {}) {
    assign(this, defs);
  }
}

/** The body of `POST /api/teams` and `PATCH /api/teams/:_id`. */
export class TeamRequest {
  @Expose()
  @Type(() => String)
  name!: string;

  @Expose()
  @Type(() => String)
  members!: string[];

  /** Never also in `members` (ADR 0030). */
  @Expose()
  @Type(() => String)
  viewers!: string[];

  constructor(defs: Partial<TeamRequest> = {}) {
    assign(this, defs);
  }
}
