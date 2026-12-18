import { Expose, Transform, Type } from "class-transformer";
import assign from "lodash/assign";

export enum UserRole {
  admin = "admin",
  editor = "editor",
}

export enum IdentityProvider {
  oidc = "oidc",
}

export class UserIdentity {
  @Expose()
  @Type(() => String)
  provider!: IdentityProvider;

  /**
   * The issuer the identity was linked under. An identity matches only the
   * configured issuer; one without an issuer never matches.
   */
  @Expose()
  @Type(() => String)
  issuer?: string;

  @Expose()
  @Type(() => String)
  subject!: string;

  @Expose()
  @Type(() => String)
  email!: string;

  @Expose()
  @Type(() => Date)
  linkedAt!: Date;
}

export class User {
  @Expose()
  @Type(() => String)
  _id!: string;

  /** The user's own Deploy prefix; only on `GET /api/me`. */
  @Expose()
  @Type(() => String)
  prefix?: string;

  /** The display name the user chose; `_id` stands in while it is unset. */
  @Expose()
  @Type(() => String)
  name?: string;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => String)
  password!: string;

  @Expose()
  @Type(() => String)
  email!: string;

  @Expose()
  @Type(() => String)
  roles!: UserRole[];

  @Expose()
  @Type(() => String)
  provider: "yandex" | "google";

  @Expose()
  @Type(() => UserIdentity)
  identities?: UserIdentity[];

  /** Only on `GET /api/me`. */
  @Expose()
  @Type(() => Boolean)
  hasPassword?: boolean;

  @Expose()
  @Type(() => String)
  cursor?: string;
}

/** The most user IDs one `GET /api/users?ids=` asks for. */
export const USERS_IDS_MAX = 100;

/** Query of `GET /api/users` (backend/api/users/models/users-filter.ts). */
export class UsersFilter {
  /** Matches the email, case-insensitively. */
  @Expose()
  @Type(() => String)
  search?: string;

  @Expose()
  @Type(() => String)
  cursor?: string;

  /**
   * Just these users (at most `USERS_IDS_MAX`), without paging; the query
   * carries them comma-separated.
   */
  @Expose()
  @Transform(({ value }) => (value as string[] | undefined)?.join(","), {
    toPlainOnly: true,
  })
  ids?: string[];

  /** The page size; the server's default (30) without it. */
  @Expose()
  @Type(() => Number)
  limit?: number;

  constructor(defs: Partial<UsersFilter> = {}) {
    assign(this, defs);
  }
}
