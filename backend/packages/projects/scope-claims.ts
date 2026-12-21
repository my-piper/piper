import { ConflictError } from "types/errors";
import { User } from "models/user";
import { createLogger } from "utils/logger";
import { isAdmin } from "utils/roles";
import {
  SCOPE_TAKEN,
  claimScopeId,
  projectScopeIds,
  releaseScopeId,
  scopeIdHolder,
  scopeIdInUse,
} from "./scope-store";

const logger = createLogger("scope-claims");

/**
 * How long a fresh claim is kept from release: a save claims its scope id
 * before it writes the Scope that names it, and a release meanwhile, by
 * another save of the Project or a look at a stale claim, must not take the
 * id away.
 */
export const SCOPE_CLAIM_GRACE_MS = 60_000;

/**
 * Claims the scope id for the Project as it saves a Scope with it (ADR 0033):
 * a scope id belongs to the first Project that saves it. A claim the Project
 * holds is dated again, so a release meanwhile keeps it. A claim whose
 * Project no longer has the id, such as one a deploy made before the Project
 * held its Scope (ADR 0034), is taken over once past the grace. Another
 * Project's id is a ConflictError; an admin may use it without taking it
 * over. Returns when this call made a new claim, else null (no id, a claim
 * the Project held, or an admin's share).
 */
export async function claimScope(
  user: User,
  project: string,
  scope: string | undefined
): Promise<Date | null> {
  if (!scope) {
    return null;
  }
  let holder = await scopeIdHolder(scope);
  if (
    holder !== undefined &&
    holder !== project &&
    !(await scopeIdInUse(scope, holder))
  ) {
    await releaseScopeId(scope, holder, graceEnd(SCOPE_CLAIM_GRACE_MS));
    holder = await scopeIdHolder(scope);
  }
  if (holder !== undefined && holder !== project) {
    if (isAdmin(user)) {
      return null;
    }
    throw new ConflictError(SCOPE_TAKEN);
  }
  try {
    const claimedAt = await claimScopeId(scope, project);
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
 * Releases each scope id the Project holds that its saved Scope no longer
 * has, so another Project may claim it; one claimed within `grace` is kept.
 * A failure is logged and never fails what ran before it: the next save or
 * the Project's removal releases again.
 */
export async function releaseScopes(
  project: string,
  { grace = SCOPE_CLAIM_GRACE_MS }: { grace?: number } = {}
): Promise<void> {
  const claimedUntil = graceEnd(grace);
  try {
    for (const scope of await projectScopeIds(project)) {
      if (!(await scopeIdInUse(scope, project))) {
        await releaseScopeId(scope, project, claimedUntil);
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
 * Writes the Project's Scope under its claim: claims the id first
 * (`claimScope`), then releases the ids the Project no longer has, such as
 * the one the write replaced. A write that fails releases only the claim it
 * made itself, unless the Project has the id or claimed it again since.
 */
export async function usingScope<T>(
  user: User,
  project: string,
  scope: string | undefined,
  write: () => Promise<T>
): Promise<T> {
  const claimedAt = await claimScope(user, project, scope);
  let result: T;
  try {
    result = await write();
  } catch (e) {
    if (claimedAt) {
      await releaseOwnClaim(scope, project, claimedAt);
    }
    throw e;
  }
  await releaseScopes(project);
  return result;
}

function graceEnd(grace: number) {
  return new Date(Date.now() - grace);
}

// releases a claim a failed write made, as `usingScope` says; a failure is
// logged, as in `releaseScopes`
async function releaseOwnClaim(
  scope: string,
  project: string,
  claimedAt: Date
) {
  try {
    if (!(await scopeIdInUse(scope, project))) {
      await releaseScopeId(scope, project, claimedAt);
    }
  } catch (e) {
    logger.error(
      { project, scope, error: e instanceof Error ? e.message : String(e) },
      "Can't release a scope id"
    );
  }
}
