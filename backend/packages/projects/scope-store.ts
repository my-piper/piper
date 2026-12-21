import mongo from "app/mongo";
import redis from "app/redis";
import { PROJECT_SCOPE_KEY } from "consts/redis";
import { ConflictError } from "types/errors";
import { toInstance, toPlain } from "utils/transform";
import { ProjectScope } from "models/project-scope";
import { User } from "models/user";

/**
 * A Project's concurrency Scope, or null when it has none (ADR 0034). Read
 * from its Redis copy; a missing copy is built again from the Project, "none"
 * included, so a Project without a Scope costs one read too. The rebuild only
 * writes an absent copy, so a save that lands meanwhile wins. A deleted
 * Project has none, so its Deploys launch without one.
 */
export async function readProjectScope(
  project: string
): Promise<ProjectScope | null> {
  let json = await redis.get(PROJECT_SCOPE_KEY(project));
  if (json === null) {
    const stored = await mongo.projects.findOne(
      { _id: project },
      { projection: { scope: 1 } }
    );
    const scope = stored?.["scope"]
      ? toInstance(stored["scope"], ProjectScope)
      : null;
    const rebuilt = scope ? JSON.stringify(toPlain(scope)) : PROJECT_SCOPE_NONE;
    const written = await redis.set(PROJECT_SCOPE_KEY(project), rebuilt, {
      NX: true,
    });
    json =
      written === null
        ? ((await redis.get(PROJECT_SCOPE_KEY(project))) ?? rebuilt)
        : rebuilt;
  }
  return json === PROJECT_SCOPE_NONE
    ? null
    : toInstance(JSON.parse(json), ProjectScope);
}

const DUPLICATE_KEY = 11000;

// the Redis copy of a Project without a Scope
const PROJECT_SCOPE_NONE = "none";

/** The 409 for a scope id another Project holds (ADR 0033). */
export const SCOPE_TAKEN = "This scope ID is used by another Project";

/**
 * Claims the scope id for the Project (`scopeClaims`, ADR 0033), or keeps the
 * claim it has; either way the claim is dated now, and that date is returned.
 * Throws ConflictError when another Project holds it, also when it claimed it
 * meanwhile: the upsert matches the Project too and fails on the `_id` index,
 * so two first claims can't both win.
 */
export async function claimScopeId(
  scope: string,
  project: string
): Promise<Date> {
  const claimedAt = new Date();
  try {
    await mongo.scopeClaims.updateOne(
      { _id: scope, project },
      { $set: { claimedAt } },
      { upsert: true }
    );
  } catch (e) {
    if ((e as { code?: unknown })?.code !== DUPLICATE_KEY) {
      throw e;
    }
    throw new ConflictError(SCOPE_TAKEN);
  }
  return claimedAt;
}

/** The `_id` of the Project holding the scope id; undefined when none does. */
export async function scopeIdHolder(
  scope: string
): Promise<string | undefined> {
  const claim = await mongo.scopeClaims.findOne({ _id: scope });
  return claim?.project;
}

/** The scope ids the Project holds. */
export async function projectScopeIds(project: string): Promise<string[]> {
  const claims = await mongo.scopeClaims
    .find({ project }, { projection: { _id: 1 } })
    .toArray();
  return claims.map(({ _id }) => _id);
}

/** Whether the Project's saved Scope has this id; a deleted one has none. */
export async function scopeIdInUse(
  scope: string,
  project: string
): Promise<boolean> {
  const found = await mongo.projects.findOne(
    { _id: project, "scope.id": scope },
    { projection: { _id: 1 } }
  );
  return !!found;
}

/**
 * Gives up the Project's claim on the scope id, if it holds it and claimed it
 * no later than `claimedUntil`: to another Project whose saved Scope still has
 * the id, as an admin may share one (ADR 0033), else to nobody.
 */
export async function releaseScopeId(
  scope: string,
  project: string,
  claimedUntil: Date
): Promise<void> {
  const held = { _id: scope, project, claimedAt: { $lte: claimedUntil } };
  const sharer = await mongo.projects.findOne(
    { "scope.id": scope, _id: { $ne: project } },
    { projection: { _id: 1 } }
  );
  if (sharer) {
    await mongo.scopeClaims.updateOne(held, {
      $set: { project: sharer._id, claimedAt: new Date() },
    });
    return;
  }
  await mongo.scopeClaims.deleteOne(held);
}

/**
 * Drops a deleted Project's Redis copy: its Deploys outlive it (ADR 0021) but
 * launch without a Scope, since the id it held may pass to another Project.
 */
export async function forgetProjectScope(project: string): Promise<void> {
  await redis.del(PROJECT_SCOPE_KEY(project));
}

/**
 * Whether another Project than `project` has a Scope with this id: an admin
 * may use another Project's id without taking it over (ADR 0033), so two
 * Projects may share one.
 */
export async function scopeSharedBeyond(
  scope: string,
  project: string
): Promise<boolean> {
  const other = await mongo.projects.findOne(
    { "scope.id": scope, _id: { $ne: project } },
    { projection: { _id: 1 } }
  );
  return !!other;
}

/** Stores a Project's Scope, or clears it with null, and its Redis copy. */
export async function writeProjectScope(
  project: string,
  scope: ProjectScope | null,
  by: User
): Promise<void> {
  const updated = {
    updatedBy: toPlain(new User({ _id: by._id })),
    updatedAt: new Date(),
  };
  await mongo.projects.updateOne(
    { _id: project },
    scope
      ? { $set: { scope: toPlain(scope), ...updated } }
      : { $unset: { scope: "" }, $set: updated }
  );
  await mirror(project, scope);
}

// writes the Project's Scope to its Redis copy; when that fails the copy is
// dropped, so the next read builds it again from Mongo instead of serving
// the old Scope
async function mirror(project: string, scope: ProjectScope | null) {
  const json = scope ? JSON.stringify(toPlain(scope)) : PROJECT_SCOPE_NONE;
  try {
    await redis.set(PROJECT_SCOPE_KEY(project), json);
  } catch (e) {
    await redis.del(PROJECT_SCOPE_KEY(project)).catch(() => undefined);
    throw e;
  }
}
