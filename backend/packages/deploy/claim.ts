import { DataError } from "types/errors";
import { User } from "models/user";
import { ownPrefix } from "packages/access/deploys";
import { isAdmin } from "utils/roles";
import { DeployAddress } from "./address";
import { deployStore as store } from "./mongo-redis-store";

/**
 * Throws DataError unless the user may claim the address for the Project
 * (#775, ADR 0022): an address the Project already holds with a Deploy or a
 * Draft stays its own, for whoever may deploy it; a new one is anyone's
 * unprefixed or under their own prefix, and admins' under any prefix.
 * Whether the user may deploy the Project, and whether another Project holds
 * the address (ConflictError, #708), are checked elsewhere.
 */
export async function checkAddress(
  user: User,
  project: string,
  { prefix, slug }: DeployAddress
): Promise<void> {
  if (isAdmin(user)) {
    return;
  }
  // A stored `_id` joins prefix and slug with "_" (`deployId`): a short
  // slug with "_" would take the `_id` of a prefixed address, `alice_report`
  // that of `alice/report`, and keep its owner out of it.
  const squats = !prefix && slug.includes("_");
  if ((!prefix && !squats) || (prefix && prefix === ownPrefix(user))) {
    return;
  }
  if ((await store.holder({ prefix, slug })) === project) {
    return;
  }
  throw new DataError(
    squats
      ? `A short address can't contain «_»: only an admin can deploy at ${slug}`
      : `Only ${prefix} or an admin can deploy at ${prefix}/${slug}`
  );
}
