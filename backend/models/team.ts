import { Expose, Type } from "core-kit/packages/transform";
import assign from "lodash/assign";
import { User } from "./user";

/** A named set of users that share Projects (ADR 0012); only admins manage it. */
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
