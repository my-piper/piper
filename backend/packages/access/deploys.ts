import { NotFoundError } from "types/errors";
import { Deploy } from "models/deploy";
import { User } from "models/user";
import { DeployAddress } from "packages/deploy/address";
import { find } from "packages/deploy/deploys";
import { checkLogged, isAdmin } from "utils/roles";

/**
 * What a user wants to do with a Deploy. Anyone logged in may read and launch
 * one by its link, as a Deploy is the way to share a Pipeline (ADR 0008); only
 * the owner of its prefix and admins may remove it.
 */
export type DeployIntent = "view" | "launch" | "remove";

export type { DeployAddress } from "packages/deploy/address";

/**
 * Whether the user owns a Deploy prefix: a user's own prefix is their
 * `prefix` (the old login of a migrated user, the `_id` of a new one); the
 * unprefixed Deploys belong to admins, who own every prefix.
 */
export function ownsPrefix(user: User, prefix: string | null | undefined) {
  return isAdmin(user) || (!!prefix && prefix === ownPrefix(user));
}

/** The user's own Deploy prefix. */
export function ownPrefix(user: User): string {
  return user.prefix ?? user._id;
}

// The Mongo filter for the Deploys a user can pick as their own: those under
// their prefix, and for admins also the unprefixed ones.
export function ownDeploys(user: User) {
  return {
    prefix: {
      $in: isAdmin(user) ? [ownPrefix(user), null] : [ownPrefix(user)],
    },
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
  const deploy = await find({ prefix, slug });
  if (!deploy) {
    throw new NotFoundError(`Deploy ${slug} is not found`);
  }
  return deploy;
}
