import { ConflictError, NotFoundError } from "types/errors";
import { Deploy } from "models/deploy";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { withUserNames } from "packages/users/user-names";
import { DeployAddress } from "./address";
import { usingScope } from "./claim";
import { addressOf, makeLive } from "./deploys";
import { deployStore as store } from "./mongo-redis-store";

// Deploy versions (ADR 0023): every deploy and published Draft is a kept
// version of its address, which points to its current one. Whoever may deploy
// the Project lists them, makes any of them current (a rollback; on a locked
// Project an admin only) and deletes those that aren't current.

export const VERSIONS_PAGE_SIZE = 20;

export type VersionsFilter = {
  // only the versions at this address
  address?: DeployAddress;
  // the `_id` of the last version of the page before
  cursor?: string;
};

/**
 * A page of the Deploy versions of a Project the user may view, newest
 * deployed first, each with its number and whether it is current; the
 * current one says since when and who made it current.
 */
export async function listProjectDeploys(
  currentUser: User | undefined,
  project: string,
  { address, cursor }: VersionsFilter = {}
): Promise<Deploy[]> {
  await loadProject(currentUser, project, "view");
  return await withUserNames(
    await store.listVersions({
      project,
      ...(address && { address: addressOf(address) }),
      ...(cursor && { after: cursor }),
      limit: VERSIONS_PAGE_SIZE,
    })
  );
}

/**
 * A version of one of the Project's Deploys, or NotFoundError when there is
 * none: another Project's looks missing. Checking access to the Project is
 * the caller's.
 */
async function versionOf(projectId: string, _id: string): Promise<Deploy> {
  const deploy = await store.getVersion(_id);
  if (!deploy || deploy.project?._id !== projectId) {
    throw new NotFoundError(`Deploy version ${_id} is not found`);
  }
  return deploy;
}

/**
 * A version of one of the Project's Deploys the user may view, with its
 * pipeline: the editor compares its inputs and outputs with the current
 * version's before making it current, as Deploy Nodes copy them.
 */
export async function getProjectDeploy(
  currentUser: User | undefined,
  projectId: string,
  _id: string
): Promise<Deploy> {
  await loadProject(currentUser, projectId, "view");
  return await versionOf(projectId, _id);
}

/**
 * Makes a kept version current, older or newer than the current one: the
 * address answers with it from then on, as after a redeploy, and records who
 * made it current and when. Allowed to whoever may deploy the Project; on a
 * locked one to admins only (ADR 0019). Making the current version current
 * again only rewrites the live copy. A version its address no longer keeps
 * for the Project (deleted, or the address removed and claimed again) is a
 * NotFoundError, and nothing is written.
 */
export async function makeCurrent(
  currentUser: User | undefined,
  projectId: string,
  _id: string
): Promise<void> {
  await loadProject(currentUser, projectId, "deploy");
  const deploy = await versionOf(projectId, _id);
  const at = await store.getAddress(addressOf(deploy));
  // an older version's scope id may have been released since and claimed by
  // another Project: it is claimed again, as a deploy claims it (ADR 0033)
  await usingScope(currentUser, projectId, deploy.scope, async () => {
    if (at?.current === deploy._id) {
      await makeLive(deploy, {
        since: at.currentSince ?? new Date(),
        by: at.currentBy?._id,
      });
      return;
    }
    await makeLive(deploy, { since: new Date(), by: currentUser._id });
  });
}

/**
 * Deletes a version that isn't current; the current one is a ConflictError:
 * make another one current first, or remove the address. Allowed to whoever
 * may deploy the Project, locked or not (ADR 0023).
 */
export async function deleteVersion(
  currentUser: User | undefined,
  projectId: string,
  _id: string
): Promise<void> {
  await loadProject(currentUser, projectId, "undeploy");
  const deploy = await versionOf(projectId, _id);
  const address = addressOf(deploy);
  if (await store.removeVersion(address, deploy._id)) {
    return;
  }
  if ((await store.getAddress(address))?.current === deploy._id) {
    throw new ConflictError(
      "This is the current version of its Deploy: make another one current first"
    );
  }
  throw new NotFoundError(`Deploy version ${_id} is not found`);
}
