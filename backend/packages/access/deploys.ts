import mongo from "app/mongo";
import { NotFoundError } from "types/errors";
import { Deploy } from "models/deploy";
import { User } from "models/user";
import { DeployAddress } from "packages/deploy/address";
import { find } from "packages/deploy/deploys";
import { deployStore } from "packages/deploy/mongo-redis-store";
import { DeployOwnership } from "packages/deploy/store";
import { checkLogged, isAdmin } from "utils/roles";
import {
  PROJECT_ACCESS_FIELDS,
  ProjectRef,
  accessibleProjects,
  allowsProject,
  checkUnlocked,
} from "./projects";

/**
 * What a user wants to do with a Deploy. Anyone logged in may read and launch
 * one by its link, as a Deploy is the way to share a Pipeline (ADR 0008); a
 * Deploy belongs to its Project, so whoever may deploy the Project and admins
 * may remove it (ADR 0022), on a locked Project only admins (ADR 0038).
 */
export type DeployIntent = "view" | "launch" | "remove";

export type { DeployAddress } from "packages/deploy/address";

/**
 * The user's own Deploy prefix: their `prefix` (the old login of a migrated
 * user), else their `_id`. Only it, or none, is theirs to claim a new address
 * under; admins claim under any (ADR 0022).
 */
export function ownPrefix(user: User): string {
  return user.prefix ?? user._id;
}

/**
 * The Deploys a user can pick as their own (ADR 0022): those of the Projects
 * they may open, and every one under their own prefix; every Deploy for
 * admins.
 */
export async function ownDeploys(user: User): Promise<DeployOwnership> {
  if (isAdmin(user)) {
    return "all";
  }
  const projects = await mongo.projects
    .find(await accessibleProjects(user), { projection: { _id: 1 } })
    .toArray();
  return {
    projects: projects.map(({ _id }) => _id as string),
    prefix: ownPrefix(user),
  };
}

/**
 * Throws unless the user may remove the Deploy at the address: admins always;
 * otherwise whoever may deploy its Project, or, when its Project is gone or
 * it has none, the owner of its prefix. Anyone else gets a NotFoundError; a
 * locked Project refuses those who may deploy it with a ForbiddenError.
 */
async function checkRemove(user: User, address: DeployAddress) {
  if (isAdmin(user)) {
    return;
  }
  // the stored copy, as claiming reads it: the live one may be missing
  const holder = await deployStore.holder(address);
  const project = holder
    ? await mongo.projects.findOne(
        { _id: holder },
        { projection: PROJECT_ACCESS_FIELDS }
      )
    : null;
  const allowed = project
    ? await allowsProject(user, project as ProjectRef, "undeploy")
    : !!address.prefix && address.prefix === ownPrefix(user);
  if (!allowed) {
    throw new NotFoundError();
  }
  if (project) {
    checkUnlocked(user, project as ProjectRef);
  }
}

/**
 * Throws unless the user may use a Deploy so: anyone logged in may read and
 * launch one, only whoever may deploy its Project and admins remove it, and
 * only admins while the Project is locked (ForbiddenError, ADR 0038). A
 * Deploy the user may not remove looks missing (NotFoundError); an anonymous
 * user is refused as not logged in.
 */
export async function checkDeploy(
  user: User | undefined,
  address: DeployAddress,
  intent: DeployIntent
) {
  checkLogged(user);
  if (intent === "remove") {
    await checkRemove(user, address);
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
