import mongo from "app/mongo";
import { DataError } from "types/errors";
import { createLogger } from "utils/logger";
import { isActive, LAST_USED_PRECISION, matches, tokenId } from "./tokens";

const logger = createLogger("api-tokens");

/**
 * The ID of the user an API Token belongs to. Throws when the token is
 * malformed, unknown, revoked or expired. Records the use at most hourly.
 */
export async function authenticateApiToken(token: string): Promise<string> {
  const _id = tokenId(token);
  if (!_id) {
    throw new DataError("API token is malformed");
  }

  const document = await mongo.apiTokens.findOne({ _id });
  if (!document || !matches(token, document.hash)) {
    throw new DataError("API token is invalid");
  }
  const now = new Date();
  if (!isActive(document, now)) {
    throw new DataError("API token has expired");
  }

  touch(_id, now);
  return document.user;
}

// Fire-and-forget: a failed write never fails the request.
function touch(_id: string, now: Date) {
  const before = new Date(now.getTime() - LAST_USED_PRECISION);
  mongo.apiTokens
    .updateOne(
      {
        _id,
        $or: [
          { lastUsedAt: { $exists: false } },
          { lastUsedAt: { $lt: before } },
        ],
      },
      { $set: { lastUsedAt: now } }
    )
    .catch((err) => logger.error(err));
}
