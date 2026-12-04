import { Expose, Transform, Type } from "utils/transform";
import assign from "lodash/assign";
import { OAuthProvider } from "packages/users/types";

export enum UserRole {
  admin = "admin",
  editor = "editor",
}

/**
 * The editor role's name before #706. Read as `editor` until no stored user
 * carries it (#707).
 */
const LEGACY_EDITOR_ROLE = "engineer";

/** Roles as read from storage or a request, with the legacy name renamed. */
function currentRoles(roles: unknown): UserRole[] | undefined {
  if (!Array.isArray(roles)) {
    return roles as undefined;
  }

  return roles.map((role) =>
    role === LEGACY_EDITOR_ROLE ? UserRole.editor : role
  );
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
  @Transform(({ value }) => currentRoles(value), { toClassOnly: true })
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
