import {
  IsBoolean,
  IsDefined,
  IsInt,
  IsString,
  Max,
  Min,
} from "class-validator";
import {
  Expose,
  IsOptional,
  MaxLength,
  Type,
  ValidateNested,
} from "utils/transform";
import assign from "lodash/assign";
import { User } from "models/user";

/** OIDC single sign-on (docs/sso.md). */
export class SsoSettings {
  @Expose()
  @Type(() => Boolean)
  enabled!: boolean;

  @Expose()
  @Type(() => String)
  issuer!: string;

  @Expose()
  @Type(() => String)
  clientId!: string;

  /** Encrypted with the Environment's key; never leaves the backend. */
  @Expose()
  @Type(() => String)
  clientSecret?: string;

  /** Button text: "Sign in with {label}". */
  @Expose()
  @Type(() => String)
  label!: string;

  constructor(defs: Partial<SsoSettings> = {}) {
    assign(this, defs);
  }
}

/**
 * How users sign in (ADR 0014). The `auth` document of the `settings`
 * collection is the only source; without it the defaults below apply.
 */
export class AuthSettings {
  @Expose()
  @Type(() => String)
  _id?: string;

  @Expose()
  @Type(() => Boolean)
  password!: boolean;

  /** Self-signup; works only while password sign-in is on. */
  @Expose()
  @Type(() => Boolean)
  signup!: boolean;

  @Expose()
  @Type(() => SsoSettings)
  sso!: SsoSettings;

  /** Create an account on the first SSO sign-in of an unknown user. */
  @Expose()
  @Type(() => Boolean)
  ssoCreateAccounts!: boolean;

  @Expose()
  @Type(() => Date)
  updatedAt?: Date;

  /** User ID; `cli` for the break-glass command, `env` for the seed. */
  @Expose()
  @Type(() => String)
  updatedBy?: string;

  constructor(defs: Partial<AuthSettings> = {}) {
    assign(this, defs);
  }
}

/** What an admin sends to change the SSO settings. */
export class SsoSettingsUpdate {
  @IsBoolean()
  @Expose()
  @Type(() => Boolean)
  enabled!: boolean;

  @IsString()
  @MaxLength(2048)
  @Expose()
  @Type(() => String)
  issuer!: string;

  @IsString()
  @MaxLength(512)
  @Expose()
  @Type(() => String)
  clientId!: string;

  /** A new secret in plain text; absent keeps the stored one. */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  @Expose()
  @Type(() => String)
  clientSecret?: string;

  @IsString()
  @MaxLength(64)
  @Expose()
  @Type(() => String)
  label!: string;

  constructor(defs: Partial<SsoSettingsUpdate> = {}) {
    assign(this, defs);
  }
}

/** The whole Authentication section, as `PUT /api/settings/auth` takes it. */
export class AuthSettingsUpdate {
  @IsBoolean()
  @Expose()
  @Type(() => Boolean)
  password!: boolean;

  @IsBoolean()
  @Expose()
  @Type(() => Boolean)
  signup!: boolean;

  @IsDefined()
  @ValidateNested()
  @Expose()
  @Type(() => SsoSettingsUpdate)
  sso!: SsoSettingsUpdate;

  @IsBoolean()
  @Expose()
  @Type(() => Boolean)
  ssoCreateAccounts!: boolean;

  constructor(defs: Partial<AuthSettingsUpdate> = {}) {
    assign(this, defs);
  }
}

/** The OIDC client a connection test discovers. */
export class SsoConnectionTest {
  @IsString()
  @MaxLength(2048)
  @Expose()
  @Type(() => String)
  issuer!: string;

  @IsString()
  @MaxLength(512)
  @Expose()
  @Type(() => String)
  clientId!: string;

  /** Absent uses the stored secret. */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  @Expose()
  @Type(() => String)
  clientSecret?: string;

  constructor(defs: Partial<SsoConnectionTest> = {}) {
    assign(this, defs);
  }
}

/** Users who could no longer sign in if a method were turned off. */
export class AuthLockout {
  /**
   * An OIDC identity under the configured issuer and no password: locked out
   * when SSO is off.
   */
  @Expose()
  @Type(() => Number)
  ssoOnly!: number;

  /**
   * A password and no OIDC identity under the configured issuer: locked out
   * when password is off.
   */
  @Expose()
  @Type(() => Number)
  passwordOnly!: number;

  /**
   * An identity linked under the configured issuer: all of them must link
   * again when the issuer changes.
   */
  @Expose()
  @Type(() => Number)
  ssoLinked!: number;

  /** OIDC identities, none under the configured issuer: they don't sign in. */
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

  @Expose()
  @Type(() => String)
  label!: string;

  constructor(defs: Partial<SsoSettingsView> = {}) {
    assign(this, defs);
  }
}

/** `GET /api/settings/auth` and the answer to `PUT`. */
export class AuthSettingsView {
  @Expose()
  @Type(() => Boolean)
  password!: boolean;

  @Expose()
  @Type(() => Boolean)
  signup!: boolean;

  @Expose()
  @Type(() => SsoSettingsView)
  sso!: SsoSettingsView;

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

/** The result of `POST /api/settings/auth/test-connection`. */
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
export const LAUNCH_KEEP_DAYS_DEFAULT = 7;

/**
 * The fewest and most Test Runs kept per target, the saved Project or one
 * Deploy Draft (ADR 0040).
 */
export const KEEP_TEST_RUNS_MIN = 1;
export const KEEP_TEST_RUNS_MAX = 50;
export const KEEP_TEST_RUNS_DEFAULT = 5;

/**
 * How long Launches are kept (ADR 0024): their Mongo records and artefacts,
 * their live state in Redis and their detail rows in ClickHouse. The
 * `launches` document of the `settings` collection is the only source.
 */
export class LaunchSettings {
  @Expose()
  @Type(() => String)
  _id?: string;

  @Expose()
  @Type(() => Number)
  keepDays!: number;

  /** How many Test Runs each target keeps (ADR 0040). */
  @Expose()
  @Type(() => Number)
  keepTestRuns!: number;

  @Expose()
  @Type(() => Date)
  updatedAt?: Date;

  /** User ID; `env` for the seed. */
  @Expose()
  @Type(() => String)
  updatedBy?: string;

  constructor(defs: Partial<LaunchSettings> = {}) {
    assign(this, defs);
  }
}

/** The body of `PUT /api/settings/launches`. */
export class LaunchSettingsUpdate {
  @Expose()
  @Type(() => Number)
  @IsDefined()
  @IsInt()
  @Min(LAUNCH_KEEP_DAYS_MIN)
  @Max(LAUNCH_KEEP_DAYS_MAX)
  keepDays!: number;

  /** Left out, the stored count stays. */
  @Expose()
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(KEEP_TEST_RUNS_MIN)
  @Max(KEEP_TEST_RUNS_MAX)
  keepTestRuns?: number;

  constructor(defs: Partial<LaunchSettingsUpdate> = {}) {
    assign(this, defs);
  }
}

/** The query of `GET /api/settings/launches`: what to count for. */
export class LaunchSettingsQuery {
  @Expose()
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(LAUNCH_KEEP_DAYS_MIN)
  @Max(LAUNCH_KEEP_DAYS_MAX)
  keepDays?: number;

  /** The Test Runs per target to count `deletableTestRuns` for. */
  @Expose()
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(KEEP_TEST_RUNS_MIN)
  @Max(KEEP_TEST_RUNS_MAX)
  keepTestRuns?: number;
}

/** The Launches section of the admin Settings page. */
export class LaunchSettingsView {
  @Expose()
  @Type(() => Number)
  keepDays!: number;

  /**
   * How many ended Launches a cleanup would delete now when keeping
   * `?keepDays=` days (the stored value without it).
   */
  @Expose()
  @Type(() => Number)
  deletable!: number;

  /** How many Test Runs each target keeps (ADR 0040). */
  @Expose()
  @Type(() => Number)
  keepTestRuns!: number;

  /**
   * How many ended Test Runs keeping `?keepTestRuns=` per target would
   * delete now (the stored value without it).
   */
  @Expose()
  @Type(() => Number)
  deletableTestRuns!: number;

  @Expose()
  @Type(() => Date)
  updatedAt?: Date;

  /** Who changed them, with the name; `env` for the seed. */
  @Expose()
  @Type(() => User)
  updatedBy?: User;

  constructor(defs: Partial<LaunchSettingsView> = {}) {
    assign(this, defs);
  }
}
