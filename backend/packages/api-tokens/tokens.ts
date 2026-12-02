import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { ApiToken, ApiTokenDocument } from "models/api-token";

export type { ApiTokenDocument };

export const API_TOKEN_PREFIX = "pip_";
export const MAX_ACTIVE_API_TOKENS = 20;
export const MAX_API_TOKEN_NAME_LENGTH = 64;
const DAY = 24 * 60 * 60 * 1000;
export const MAX_API_TOKEN_LIFETIME = 365 * DAY;
// A client computes "1 year from now" on its own clock.
const CLOCK_SKEW = DAY;
export const LAST_USED_PRECISION = 60 * 60 * 1000;

const TOKEN = /^pip_([^_]+)_([A-Za-z0-9_-]+)$/;

/** A new token string for the record `_id`. */
export function newToken(_id: string): string {
  return `${hintOf(_id)}${randomBytes(32).toString("base64url")}`;
}

/** The record ID a token names, or undefined when it is not an API Token. */
export function tokenId(token: string): string | undefined {
  return TOKEN.exec(token)?.[1];
}

export function hashOf(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function matches(token: string, hash: string): boolean {
  const actual = Buffer.from(hashOf(token), "hex");
  const expected = Buffer.from(hash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function isActive(
  { expiresAt }: Pick<ApiTokenDocument, "expiresAt">,
  now: Date
): boolean {
  return expiresAt === null || expiresAt > now;
}

/** Mongo filter for a user's tokens that have not expired. */
export function activeOf(user: string, now: Date) {
  return {
    user,
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
  };
}

export function latestAllowedExpiry(now: Date): Date {
  return new Date(now.getTime() + MAX_API_TOKEN_LIFETIME + CLOCK_SKEW);
}

function hintOf(_id: string): string {
  return `${API_TOKEN_PREFIX}${_id}_`;
}

export function toApiToken(
  { _id, name, createdAt, expiresAt, lastUsedAt }: ApiTokenDocument,
  token?: string
): ApiToken {
  return new ApiToken({
    _id,
    name,
    hint: hintOf(_id),
    createdAt,
    expiresAt: expiresAt ?? null,
    lastUsedAt,
    token,
  });
}
