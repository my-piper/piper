import { Expose, Type } from "utils/transform";
import assign from "lodash/assign";
import { OAuthProvider } from "packages/users/types";

export enum UserRole {
  admin = "admin",
  engineer = "engineer",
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

  constructor(defs: Partial<UserIdentity> = {}) {
    assign(this, defs);
  }
}

export class User {
  @Expose()
  @Type(() => String)
  _id!: string;

  /**
   * The user's own Deploy prefix: a migrated user keeps their old login, so
   * their Deploy URLs stay; a new user's is their `_id`.
   */
  @Expose()
  @Type(() => String)
  prefix?: string;

  /**
   * The login a migrated user had as `_id` before IDs became opaque; only
   * tokens issued before the migration are resolved by it. Never sent out.
   */
  @Expose()
  @Type(() => String)
  legacyId?: string;

  /** The display name the user chose, shown instead of `_id` where set. */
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
  provider!: OAuthProvider;

  @Expose()
  @Type(() => UserIdentity)
  identities?: UserIdentity[];

  @Expose()
  @Type(() => String)
  cursor!: string;

  constructor(defs: Partial<User> = {}) {
    assign(this, defs);
  }
}
