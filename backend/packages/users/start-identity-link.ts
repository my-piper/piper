import { OIDC_AUTH } from "consts/oidc";
import { OIDC_LINK_EXPIRED, OIDC_LINK_KEY } from "consts/redis";
import redis from "core-kit/packages/redis";
import { DataError } from "core-kit/types/errors";
import { User } from "models/user";
import { randomBytes } from "node:crypto";

/**
 * Issues a single-use ticket that lets the oauth process connect a single
 * sign-on identity to the user; it expires after `expiresIn` seconds.
 */
export async function startIdentityLink(currentUser: User) {
  if (!OIDC_AUTH) {
    throw new DataError("Single sign-on is disabled");
  }

  const ticket = randomBytes(32).toString("base64url");
  await redis.setEx(OIDC_LINK_KEY(ticket), OIDC_LINK_EXPIRED, currentUser._id);
  return { ticket, expiresIn: OIDC_LINK_EXPIRED };
}
