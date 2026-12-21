import { createLogger } from "utils/logger";
import { ConflictError, DataError } from "types/errors";
import { RunScope } from "models/run-scope";
import { User } from "models/user";
import { ownPrefix } from "packages/access/deploys";
import { isAdmin } from "utils/roles";
import { DeployAddress } from "./address";
import { deployStore as store } from "./mongo-redis-store";

const logger = createLogger("deploy-claim");

const SCOPE_TAKEN = "This scope ID is used by another Project";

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
  if (!prefix || prefix === ownPrefix(user)) {
    return;
  }
  if ((await store.holder({ prefix, slug })) === project) {
    return;
  }
  throw new DataError(
    `Only ${prefix} or an admin can deploy at ${prefix}/${slug}`
  );
}

/**
 * Claims the scope id for the Project as it deploys or drafts with it (#1051,
 * ADR 0033): a scope id belongs to the first Project that uses it, activated
 * or not, and every Deploy and Draft of that Project may use it. A claim the
 * Project holds is dated again, so a release meanwhile keeps it. Another
 * Project's id is a ConflictError; an admin may use it without taking it
 * over. Returns when this call made a new claim, else null (no scope id, a
 * claim the Project held, or an admin's share). Whether the user may deploy
 * or draft the Project is checked elsewhere.
 */
export async function claimScope(
  user: User,
  project: string,
  scope: RunScope | undefined
): Promise<Date | null> {
  const id = scope?.id;
  if (!id) {
    return null;
  }
  const holder = await store.scopeHolder(id);
  if (holder !== undefined && holder !== project) {
    if (isAdmin(user)) {
      return null;
    }
    throw new ConflictError(SCOPE_TAKEN);
  }
  try {
    const claimedAt = await store.claimScope(id, project);
    return holder === undefined ? claimedAt : null;
  } catch (e) {
    // another Project claimed it since the look: an admin still shares it
    if (isAdmin(user) && e instanceof ConflictError) {
      return null;
    }
    throw e;
  }
}

/**
 * How long a fresh claim is kept from release: a deploy, Draft or rollback
 * claims its scope id before it writes the version or Draft that names it,
 * and a release for the same Project meanwhile must not take the id away.
 */
export const SCOPE_CLAIM_GRACE_MS = 60_000;

/**
 * Releases each scope id the Project holds that neither the current version
 * at one of its addresses nor one of its Drafts names any longer, so another
 * Project may claim it; one claimed within `grace` is kept (ADR 0033). A
 * failure is logged and never fails what ran before it: the next deploy,
 * Draft, rollback or removal releases again.
 */
export async function releaseScopes(
  project: string | null | undefined,
  { grace = SCOPE_CLAIM_GRACE_MS }: { grace?: number } = {}
): Promise<void> {
  if (!project) {
    return;
  }
  const claimedUntil = new Date(Date.now() - grace);
  try {
    for (const scope of await store.projectScopes(project)) {
      if (!(await store.scopeInUse(scope, project))) {
        await store.releaseScope(scope, project, claimedUntil);
      }
    }
  } catch (e) {
    logger.error(
      { project, error: e instanceof Error ? e.message : String(e) },
      "Can't release scope ids"
    );
  }
}

/**
 * Writes what makes the Project use the scope id (a deploy, a Draft, a
 * rollback) under its claim: claims it first (`claimScope`), then releases
 * the ids nothing of the Project names any longer, such as the one the write
 * replaced. A write that fails releases only the claim it made itself, unless
 * the Project uses the id or claimed it again since: another write of the
 * Project may be under way, and the live copy may still name the id the
 * write meant to replace.
 */
export async function usingScope<T>(
  user: User,
  project: string,
  scope: RunScope | undefined,
  write: () => Promise<T>
): Promise<T> {
  const claimedAt = await claimScope(user, project, scope);
  let result: T;
  try {
    result = await write();
  } catch (e) {
    if (claimedAt) {
      await releaseOwnClaim(scope.id, project, claimedAt);
    }
    throw e;
  }
  await releaseScopes(project);
  return result;
}

// releases a claim a failed write made, as `usingScope` says; a failure is
// logged, as in `releaseScopes`
async function releaseOwnClaim(
  scope: string,
  project: string,
  claimedAt: Date
) {
  try {
    if (!(await store.scopeInUse(scope, project))) {
      await store.releaseScope(scope, project, claimedAt);
    }
  } catch (e) {
    logger.error(
      { project, scope, error: e instanceof Error ? e.message : String(e) },
      "Can't release a scope id"
    );
  }
}
