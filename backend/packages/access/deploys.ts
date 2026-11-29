import { DEPLOY } from "consts/redis";
import redis from "core-kit/packages/redis";
import { toInstance } from "core-kit/packages/transform";
import { NotFoundError } from "core-kit/types/errors";
import { Deploy } from "models/deploy";
import { User } from "models/user";
import { checkLogged, isAdmin } from "utils/http";

/**
 * What a user wants to do with a Deploy. Anyone logged in may read and launch
 * one by its link, as a Deploy is the way to share a Pipeline (ADR 0008); only
 * the owner of its prefix and admins may remove it.
 */
export type DeployIntent = "view" | "launch" | "remove";

/** A Deploy as addressed in a URL: a missing prefix is an unprefixed Deploy. */
export type DeployAddress = { prefix?: string | null; slug: string };

/**
 * Whether the user owns a Deploy prefix: a user's own prefix is their `_id`;
 * the unprefixed Deploys belong to admins, who own every prefix.
 */
export function ownsPrefix(user: User, prefix: string | null | undefined) {
  return isAdmin(user) || (!!prefix && prefix === user._id);
}

// The Mongo filter for the Deploys a user can pick as their own: those under
// their prefix, and for admins also the unprefixed ones.
export function ownDeploys(user: User) {
  return {
    prefix: { $in: isAdmin(user) ? [user._id, null] : [user._id] },
  };
}

/**
 * Throws unless the user may use a Deploy so: anyone logged in may read and
 * launch one, only the owner of its prefix and admins remove it. Another
 * user's Deploy looks missing (NotFoundError); an anonymous user is refused
 * as not logged in.
 */
export async function checkDeploy(
  user: User | undefined,
  { prefix }: DeployAddress,
  intent: DeployIntent
) {
  checkLogged(user);
  if (intent === "remove" && !ownsPrefix(user, prefix)) {
    throw new NotFoundError();
  }
}

/**
 * Loads the live Deploy to read or launch it, or throws NotFoundError when it
 * is missing. An anonymous user is refused as not logged in.
 */
export async function loadDeploy(
  user: User | undefined,
  { prefix, slug }: DeployAddress,
  intent: Exclude<DeployIntent, "remove">
): Promise<Deploy> {
  await checkDeploy(user, { prefix, slug }, intent);
  const json = await redis.get(DEPLOY(slug, prefix || null));
  if (!json) {
    throw new NotFoundError(`Deploy ${slug} is not found`);
  }
  return toInstance(JSON.parse(json) as object, Deploy);
}

/**
 * The Mongo filter for exactly one stored Deploy: its `_id` and its own
 * `prefix` and `slug` fields (`null` also matches an unset prefix).
 */
export function storedDeploy({ prefix, slug }: DeployAddress) {
  return {
    _id: [...(prefix ? [prefix] : []), slug].join("_"),
    prefix: prefix || null,
    slug,
  };
}
