import { Expose, Type } from "class-transformer";
import assign from "lodash/assign";
import { User } from "./user";

/** Who changed the settings from the server, not from the Settings page. */
export const SETTINGS_CHANGED_BY_CLI = "cli";
export const SETTINGS_CHANGED_BY_ENV = "env";

/** Why `PUT /api/settings/auth` refused a change (`details.code`). */
export type AuthSettingsErrorCode =
  | "no_sign_in_method"
  | "admin_without_sso"
  | "sso_incomplete"
  | "sso_discovery_failed";

export const AUTH_SETTINGS_ERROR_CODES: AuthSettingsErrorCode[] = [
  "no_sign_in_method",
  "admin_without_sso",
  "sso_incomplete",
  "sso_discovery_failed",
];

/** Users who could no longer sign in if a method were turned off. */
export class AuthLockout {
  /** An OIDC identity under the configured issuer and no password. */
  @Expose()
  @Type(() => Number)
  ssoOnly!: number;

  /** A password and no OIDC identity under the configured issuer. */
  @Expose()
  @Type(() => Number)
  passwordOnly!: number;

  /** An identity under the configured issuer: they link again when it changes. */
  @Expose()
  @Type(() => Number)
  ssoLinked!: number;

  /** OIDC identities, none under the configured issuer. */
  @Expose()
  @Type(() => Number)
  ssoStale!: number;

  constructor(defs: Partial<AuthLockout> = {}) {
    assign(this, defs);
  }
}

/** The SSO settings as admins see them: the secret only as set or not. */
export class SsoSettingsView {
  @Expose()
  @Type(() => Boolean)
  enabled!: boolean;

  @Expose()
  @Type(() => String)
  issuer!: string;

  @Expose()
  @Type(() => String)
  clientId!: string;

  @Expose()
  @Type(() => Boolean)
  clientSecretSet!: boolean;

  /** Button text: "Sign in with {label}". */
  @Expose()
  @Type(() => String)
  label!: string;

  constructor(defs: Partial<SsoSettingsView> = {}) {
    assign(this, defs);
  }
}

/** `GET /api/settings/auth` and the answer to `PUT` (ADR 0014). */
export class AuthSettingsView {
  @Expose()
  @Type(() => Boolean)
  password!: boolean;

  /** Self-signup; works only while password sign-in is on. */
  @Expose()
  @Type(() => Boolean)
  signup!: boolean;

  @Expose()
  @Type(() => SsoSettingsView)
  sso!: SsoSettingsView;

  /** Create an account on the first SSO sign-in of an unknown user. */
  @Expose()
  @Type(() => Boolean)
  ssoCreateAccounts!: boolean;

  /** The redirect URI to register at the provider. */
  @Expose()
  @Type(() => String)
  redirectUri!: string;

  @Expose()
  @Type(() => AuthLockout)
  lockout!: AuthLockout;

  @Expose()
  @Type(() => Date)
  updatedAt?: Date;

  /**
   * The admin with their current name (no name: deleted); `_id` is `cli`
   * for the break-glass command or `env` for the seed.
   */
  @Expose()
  @Type(() => User)
  updatedBy?: User;

  constructor(defs: Partial<AuthSettingsView> = {}) {
    assign(this, defs);
  }
}

/** What an admin sends to change the SSO settings. */
export class SsoSettingsUpdate {
  @Expose()
  @Type(() => Boolean)
  enabled!: boolean;

  @Expose()
  @Type(() => String)
  issuer!: string;

  @Expose()
  @Type(() => String)
  clientId!: string;

  /** A new secret; left out keeps the stored one. */
  @Expose()
  @Type(() => String)
  clientSecret?: string;

  @Expose()
  @Type(() => String)
  label!: string;

  constructor(defs: Partial<SsoSettingsUpdate> = {}) {
    assign(this, defs);
  }
}

/** The body of `PUT /api/settings/auth`. */
export class AuthSettingsUpdate {
  @Expose()
  @Type(() => Boolean)
  password!: boolean;

  @Expose()
  @Type(() => Boolean)
  signup!: boolean;

  @Expose()
  @Type(() => SsoSettingsUpdate)
  sso!: SsoSettingsUpdate;

  @Expose()
  @Type(() => Boolean)
  ssoCreateAccounts!: boolean;

  constructor(defs: Partial<AuthSettingsUpdate> = {}) {
    assign(this, defs);
  }
}

/** The body of `POST /api/settings/auth/test-connection`. */
export class SsoConnectionTest {
  @Expose()
  @Type(() => String)
  issuer!: string;

  @Expose()
  @Type(() => String)
  clientId!: string;

  /** Left out uses the stored secret. */
  @Expose()
  @Type(() => String)
  clientSecret?: string;

  constructor(defs: Partial<SsoConnectionTest> = {}) {
    assign(this, defs);
  }
}

/** The answer of `POST /api/settings/auth/test-connection`. */
export class SsoConnectionResult {
  @Expose()
  @Type(() => Boolean)
  ok!: boolean;

  /** The issuer the provider reports, when discovery worked. */
  @Expose()
  @Type(() => String)
  issuer?: string;

  /** Why discovery failed. */
  @Expose()
  @Type(() => String)
  error?: string;

  constructor(defs: Partial<SsoConnectionResult> = {}) {
    assign(this, defs);
  }
}

/** The fewest and most days a Launch can be kept (ADR 0024). */
export const LAUNCH_KEEP_DAYS_MIN = 1;
export const LAUNCH_KEEP_DAYS_MAX = 90;

/** The fewest and most Test Runs a target keeps (ADR 0040). */
export const KEEP_TEST_RUNS_MIN = 1;
export const KEEP_TEST_RUNS_MAX = 50;

/** `GET /api/settings/launches` and the answer to `PUT` (ADR 0024). */
export class LaunchSettingsView {
  /** Days Launches, their live state and detail rows are kept. */
  @Expose()
  @Type(() => Number)
  keepDays!: number;

  /** Ended Launches a cleanup would delete now for the days asked about. */
  @Expose()
  @Type(() => Number)
  deletable!: number;

  /**
   * How many Test Runs each target keeps: the saved Project and each Deploy
   * Draft (ADR 0040).
   */
  @Expose()
  @Type(() => Number)
  keepTestRuns!: number;

  /** Ended Test Runs that keeping the count asked about would delete now. */
  @Expose()
  @Type(() => Number)
  deletableTestRuns!: number;

  @Expose()
  @Type(() => Date)
  updatedAt?: Date;

  /** The admin with their current name; `_id` is `env` for the seed. */
  @Expose()
  @Type(() => User)
  updatedBy?: User;

  constructor(defs: Partial<LaunchSettingsView> = {}) {
    assign(this, defs);
  }
}

/** The body of `PUT /api/settings/launches`. */
export class LaunchSettingsUpdate {
  @Expose()
  @Type(() => Number)
  keepDays!: number;

  /** Left out, the stored count stays. */
  @Expose()
  @Type(() => Number)
  keepTestRuns?: number;

  constructor(defs: Partial<LaunchSettingsUpdate> = {}) {
    assign(this, defs);
  }
}
