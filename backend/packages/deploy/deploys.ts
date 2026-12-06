import { toInstance, toPlain } from "utils/transform";
import { DataError } from "types/errors";
import { Deploy } from "models/deploy";
import { DeployRequest } from "models/deploy-request";
import { Project } from "models/project";
import { User } from "models/user";
import { showProjectEnvironment } from "packages/environment/project-environment";
import "reflect-metadata";
import { DeployAddress, deployId } from "./address";
import { deployStore as store } from "./mongo-redis-store";

// A Deploy is a frozen copy of a Project, the way to share its Pipeline (ADR
// 0008): launches read the live copy in Redis, lists the stored one in Mongo.

export function addressOf({ prefix, slug }: DeployAddress): DeployAddress {
  return { prefix: prefix || null, slug };
}

/**
 * The parts of a Project a Deploy and a Draft both freeze: its Pipeline,
 * launch request, Environment, and its title and owner, which launches from
 * the Deploy and their Child Launches copy so the owner keeps seeing them,
 * and what this deploy changes, at the request's address.
 */
export function snapshot(
  project: Project,
  { prefix, slug, scope, whatIsChanged }: DeployRequest
) {
  const { _id, title, createdBy, pipeline, launchRequest, environment } =
    project;
  return {
    _id: deployId(addressOf({ prefix, slug })),
    prefix,
    slug,
    whatIsChanged,
    scope,
    pipeline,
    launchRequest,
    environment,
    project: new Project({
      _id,
      title,
      ...(createdBy?._id && { createdBy: new User({ _id: createdBy._id }) }),
    }),
  };
}

/**
 * Freezes a Project into the Deploy at the request's address (`snapshot`),
 * recording who deployed it.
 * An address belongs to the Project that first deployed or drafted there
 * until that Deploy is removed (#708, #751): the same Project replaces its
 * Deploy; another Project, or a Deploy with no Project, gets ConflictError, as
 * when another address holds its `_id`. Deleting the Project frees nothing.
 * Checking that the user may use the address is the caller's.
 */
export async function freeze(
  project: Project,
  request: DeployRequest,
  deployer?: Pick<User, "_id">
): Promise<Deploy> {
  return await goLive(
    new Deploy({
      ...snapshot(project, request),
      deployedAt: new Date(),
      ...(deployer && { deployedBy: new User({ _id: deployer._id }) }),
    })
  );
}

/**
 * Writes a Deploy's stored and live copies and marks its Project with the
 * address; `freeze` and publishing a Draft both end here.
 */
export async function goLive(deploy: Deploy): Promise<Deploy> {
  const address = addressOf(deploy);
  const plain = toPlain(deploy);
  // stored first: a taken address fails before anything else is written
  await store.saveStored(address, deploy.project._id, plain);
  await store.setLive(address, JSON.stringify(plain));
  await store.markProject(deploy.project._id, address);
  return deploy;
}

/** The live Deploy at the address, or null when there is none. */
export async function find(address: DeployAddress): Promise<Deploy | null> {
  const json = await store.getLive(addressOf(address));
  return json ? toInstance(JSON.parse(json) as object, Deploy) : null;
}

/** The live Deploy at the address; throws DataError when there is none. */
export async function get(address: DeployAddress): Promise<Deploy> {
  const deploy = await find(address);
  if (!deploy) {
    throw new DataError(`Deploy ${address.slug} is not found`);
  }
  return deploy;
}

/**
 * Removes both copies of a Deploy; whether either existed. The live copy goes
 * first: its key is unambiguous and deleting it again is harmless, so a retry
 * after a failure still finishes.
 */
export async function remove(address: DeployAddress): Promise<boolean> {
  const live = await store.removeLive(addressOf(address));
  const stored = await store.removeStored(addressOf(address));
  return live || stored;
}

/**
 * A Deploy as anyone with its link sees it: Secret Variables of its
 * Environment are placeholders, as for a Project (`get-project.ts`), and its
 * Project names no owner.
 */
export function view(deploy: Deploy): Deploy {
  const shown = toInstance(toPlain(deploy), Deploy);
  if (shown.environment) {
    shown.environment = showProjectEnvironment(shown.environment);
  }
  if (shown.project) {
    const { _id, title } = shown.project;
    shown.project = new Project({ _id, title });
  }
  return shown;
}

export type OwnerBackfill = {
  // addresses as "prefix/slug" or "slug"
  filled: string[];
  // Deploys whose Project no longer exists
  skipped: string[];
};

/**
 * Copies the owner of the source Project onto each stored Deploy frozen
 * without one, in Mongo and in its live copy. A Deploy whose Project is gone
 * is skipped. With `dryRun` nothing is written.
 */
export async function backfillOwners({
  dryRun = false,
}: { dryRun?: boolean } = {}): Promise<OwnerBackfill> {
  const result: OwnerBackfill = { filled: [], skipped: [] };
  for (const deploy of await store.ownerless()) {
    const address = addressOf(deploy);
    const label = [address.prefix, address.slug].filter(Boolean).join("/");
    const owner = deploy.project?._id
      ? await store.projectOwner(deploy.project._id)
      : null;
    if (!owner) {
      result.skipped.push(label);
      continue;
    }

    if (!dryRun) {
      // the live copy first: until the stored one has its owner the Deploy
      // stays ownerless, so a run that fails in between is simply repeated
      const json = await store.getLive(address);
      const live = json
        ? (JSON.parse(json) as { project?: { createdBy?: object } })
        : null;
      // a live copy with an owner was redeployed since: it is newer, keep it
      if (live && !live.project?.createdBy) {
        // only the owner changes: the rest of the live copy stays as written
        live.project = { ...live.project, createdBy: { _id: owner } };
        await store.setLive(address, JSON.stringify(live));
      }
      await store.setStoredOwner(address, owner);
    }
    result.filled.push(label);
  }
  return result;
}

/**
 * Copies the owner of each stored Deploy onto its live copy when they differ,
 * as after the migration that made user IDs opaque (#592): a Mongo migration
 * rewrites the stored copies only. Running it again changes nothing. With
 * `dryRun` nothing is written. Returns the addresses whose live copy changed.
 */
export async function resyncOwners({
  dryRun = false,
}: { dryRun?: boolean } = {}): Promise<string[]> {
  const synced: string[] = [];
  for (const deploy of await store.owned()) {
    const address = addressOf(deploy);
    const owner = deploy.project.createdBy._id;
    const json = await store.getLive(address);
    if (!json) {
      continue;
    }
    const live = JSON.parse(json) as {
      project?: { createdBy?: { _id?: string } };
    };
    if (live.project?.createdBy?._id === owner) {
      continue;
    }

    if (!dryRun) {
      // only the owner changes: the rest of the live copy stays as written
      live.project = {
        ...live.project,
        createdBy: { ...live.project?.createdBy, _id: owner },
      };
      await store.setLive(address, JSON.stringify(live));
    }
    synced.push([address.prefix, address.slug].filter(Boolean).join("/"));
  }
  return synced;
}
