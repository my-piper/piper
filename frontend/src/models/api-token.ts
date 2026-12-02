import { Expose, Type } from "class-transformer";

/** At most this many characters in an API Token's name. */
export const API_TOKEN_NAME_MAX = 64;

/**
 * One of the user's API Tokens (`/api/me/api-tokens`). The token itself is
 * set only in the response that creates it.
 */
export class ApiToken {
  @Expose()
  @Type(() => String)
  _id!: string;

  @Expose()
  @Type(() => String)
  name!: string;

  /** The token's start, `pip_<_id>_`, to tell it apart in a list. */
  @Expose()
  @Type(() => String)
  hint!: string;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  /** Null when the token never expires. */
  @Expose()
  @Type(() => Date)
  expiresAt!: Date | null;

  @Expose()
  @Type(() => Date)
  lastUsedAt?: Date;

  @Expose()
  @Type(() => String)
  token?: string;
}

/** The body of `POST /api/me/api-tokens`. */
export class ApiTokenRequest {
  @Expose()
  @Type(() => String)
  name!: string;

  /** Null for a token that never expires. */
  @Expose()
  @Type(() => Date)
  expiresAt!: Date | null;

  constructor(defs: Partial<ApiTokenRequest> = {}) {
    Object.assign(this, defs);
  }
}

/** The lifetimes offered when a token is created; null never expires. */
export const API_TOKEN_LIFETIMES: { label: string; days: number | null }[] = [
  { label: $localize`:@@label.days_30:30 days`, days: 30 },
  { label: $localize`:@@label.days_90:90 days`, days: 90 },
  { label: $localize`:@@label.year_1:1 year`, days: 365 },
  { label: $localize`:@@label.never:Never`, days: null },
];

/** The default lifetime: one year. */
export const DEFAULT_API_TOKEN_LIFETIME = API_TOKEN_LIFETIMES[2];

export function expiryOf(days: number | null, now = new Date()): Date | null {
  return days === null ? null : new Date(now.getTime() + days * 86_400_000);
}
