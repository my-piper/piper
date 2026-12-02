import mongo from "app/mongo";
import { DataError } from "types/errors";
import { User } from "models/user";
import { ApiToken } from "models/api-token";
import { sid } from "utils/string";
import {
  activeOf,
  ApiTokenDocument,
  hashOf,
  latestAllowedExpiry,
  MAX_ACTIVE_API_TOKENS,
  MAX_API_TOKEN_NAME_LENGTH,
  newToken,
  toApiToken,
} from "./tokens";

export type NewApiToken = {
  name: unknown;
  /** An ISO date at most a year ahead, or null for a token that never expires. */
  expiresAt: unknown;
};

/**
 * Issues an API Token for the current user and keeps only its hash. The
 * returned model carries the token; it cannot be read again.
 */
export async function createApiToken(
  currentUser: User,
  request: NewApiToken
): Promise<ApiToken> {
  const now = new Date();
  const name = toName(request.name);
  const expiresAt = toExpiry(request.expiresAt, now);

  const active = await mongo.apiTokens.countDocuments(
    activeOf(currentUser._id, now)
  );
  if (active >= MAX_ACTIVE_API_TOKENS) {
    throw new DataError(
      `You can have at most ${MAX_ACTIVE_API_TOKENS} API tokens; revoke one first`
    );
  }

  const _id = sid();
  const token = newToken(_id);
  const document: ApiTokenDocument = {
    _id,
    user: currentUser._id,
    name,
    hash: hashOf(token),
    createdAt: now,
    expiresAt,
  };
  await mongo.apiTokens.insertOne(document);
  return toApiToken(document, token);
}

function toName(source: unknown): string {
  const name = typeof source === "string" ? source.trim() : "";
  if (name.length < 1 || name.length > MAX_API_TOKEN_NAME_LENGTH) {
    throw new DataError(
      `API token name must be 1 to ${MAX_API_TOKEN_NAME_LENGTH} characters`
    );
  }
  return name;
}

function toExpiry(source: unknown, now: Date): Date | null {
  if (source === null) {
    return null;
  }
  const expiresAt =
    typeof source === "string" ? new Date(source) : new Date(NaN);
  if (
    isNaN(expiresAt.getTime()) ||
    expiresAt <= now ||
    expiresAt > latestAllowedExpiry(now)
  ) {
    throw new DataError(
      "API token expiry must be a date within a year, or null for never"
    );
  }
  return expiresAt;
}
