import { toInstance, toPlain } from "utils/transform";
import { DataError, NotFoundError } from "types/errors";
import { Deploy } from "models/deploy";
import { DeployRequest } from "models/deploy-request";
import { Project } from "models/project";
import { User } from "models/user";
import { checkUnarchived } from "packages/access/projects";
import { showProjectEnvironment } from "packages/environment/project-environment";
import { hasTestCases } from "packages/tests/gate";
import "reflect-metadata";
import { DeployAddress, deployId } from "./address";
import { keepVersionsAfterDeploy } from "./cleanup";
import { deployStore as store } from "./mongo-redis-store";
import { CurrentChange } from "./store";

// A Deploy is a frozen copy of a Project, the way to share its Pipeline (ADR
// 0008): launches read the live copy in Redis, lists the stored one in Mongo.

export function addressOf({ prefix, slug }: DeployAddress): DeployAddress {
  return { prefix: prefix || null, slug };
}

/**
 * The parts of a Project a Deploy and a Draft both freeze: its Pipeline,
 * launch request, Environment, and its title and owner, which launches from
 * the Deploy and their Child Launches copy so the owner keeps seeing them,
 * and what this deploy changes, at the request's address. Its callers must
 * send the required inputs (`strictInputs`, ADR 0037).
 */
export function snapshot(
  project: Project,
  { prefix, slug, whatIsChanged }: DeployRequest
) {
  const { _id, title, createdBy, pipeline, launchRequest, environment } =
    project;
  return {
    _id: deployId(addressOf({ prefix, slug })),
    prefix,
    slug,
    whatIsChanged,
    strictInputs: true,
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
 * Freezes a Project into a new version of the Deploy at the request's address
 * (`snapshot`), recording who deployed it, and makes it current (ADR 0023).
 * An address belongs to the Project that first deployed or drafted there
 * until its Deploy is removed (#708, #751): the same Project adds a version;
 * another Project, or a Deploy with no Project, gets ConflictError.
 * Deleting the Project frees nothing.
 * Checking that the user may use the address is the caller's.
 * A Project with Test Cases is refused with DataError: nobody deploys it
 * without a Draft, an admin neither (ADR 0040). An Archived Project is
 * refused with ForbiddenError until it is unarchived (ADR 0042).
 */
export async function freeze(
  project: Project,
  request: DeployRequest,
  deployer?: Pick<User, "_id">
): Promise<Deploy> {
  checkUnarchived(project);
  // the way live for a Project with Test Cases is a tested Draft (ADR 0040)
  if (await hasTestCases(project._id)) {
    throw new DataError(
      "This project has tests: save a draft and run them, then publish it"
    );
  }
  return await goLive(
    new Deploy({
      ...snapshot(project, request),
      deployedAt: new Date(),
      ...(deployer && { deployedBy: new User({ _id: deployer._id }) }),
    })
  );
}

/**
 * Stores a Deploy as a new version at its address, makes it current, marks
 * its Project with the address and keeps only as many versions there as the
 * Project's `keepDeploys` says; `freeze` and publishing a Draft both end
 * here. Returns the version as stored, with its `_id` and number.
 */
export async function goLive(deploy: Deploy): Promise<Deploy> {
  const address = addressOf(deploy);
  // stored first: a taken address fails before anything else is written
  const { _id, version } = await store.addVersion(
    address,
    deploy.project._id,
    toPlain(deploy)
  );
  const stored = new Deploy({ ...deploy, _id, version });
  await makeLive(stored, {
    since: deploy.deployedAt,
    by: deploy.deployedBy?._id,
  });
  await store.markProject(deploy.project._id, address);
  // the Project's `keepDeploys`; a failure never fails the deploy (#786)
  await keepVersionsAfterDeploy(deploy.project._id, address);
  return stored;
}

/**
 * Points the version's address to it and rewrites the live copy, which
 * launches by the address read from then on. Throws NotFoundError, writing
 * nothing, when the address no longer keeps the version for its Project: it
 * was deleted, or the address removed and maybe claimed by another Project.
 */
export async function makeLive(
  deploy: Deploy,
  change: CurrentChange
): Promise<void> {
  const address = addressOf(deploy);
  // the pointer first: a live copy left behind is rewritten by a retry
  if (
    !(await store.setCurrent(address, deploy.project?._id, deploy._id, change))
  ) {
    throw new NotFoundError(`Deploy version ${deploy._id} is not found`);
  }
  await store.setLive(address, JSON.stringify(toPlain(deploy)));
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
 * Removes a Deploy address: its live copy, every version and the address
 * itself, which another Project may then claim; whether any of them existed.
 * The live copy goes first: its key is unambiguous and deleting it again is
 * harmless, so a retry after a failure still finishes.
 */
export async function remove(address: DeployAddress): Promise<boolean> {
  const live = await store.removeLive(addressOf(address));
  const stored = await store.removeAddress(addressOf(address));
  return live || stored;
}

/**
 * A Deploy as anyone with its link sees it: Secret Variables of its
 * Environment are placeholders, as for a Project (`get-project.ts`), its
 * Project names no owner and what its tests said is left out.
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
  // what its tests said is the Project's business, shown with its versions
  delete shown.tests;
  return shown;
}

export type OwnerBackfill = {
  // addresses as "prefix/slug" or "slug"
  filled: string[];
  // Deploys whose Project no longer exists
  skipped: string[];
};

/**
 * Copies the owner of the source Project onto each stored version frozen
 * without one, in Mongo and in its address's live copy. A version whose
 * Project is gone is skipped. With `dryRun` nothing is written.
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
      await store.setStoredOwner(deploy._id, owner);
    }
    result.filled.push(label);
  }
  return result;
}

/**
 * Copies the owner of each current version onto its live copy when they differ,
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

/**
 * Rewrites live copies in place, for a data migration: `convert` gets each
 * one as stored and returns the new one, or null to leave it. A copy that a
 * deploy replaced meanwhile is kept, and `skipped` hears of its address.
 * Without `apply` nothing is written.
 */
export async function convertLiveDeploys(
  convert: (address: string, live: object) => object | null,
  apply: boolean,
  skipped: (address: string) => void
): Promise<void> {
  for (const address of await store.allAddresses()) {
    const json = await store.getLive(address);
    if (!json) {
      continue;
    }
    const converted = convert(deployId(address), JSON.parse(json) as object);
    if (
      converted &&
      apply &&
      !(await store.replaceLive(address, json, JSON.stringify(converted)))
    ) {
      skipped(deployId(address));
    }
  }
}
