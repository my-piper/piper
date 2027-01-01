import { Deploy } from "models/deploy";
import { User } from "models/user";
import { ownDeploys } from "packages/access/deploys";
import { canFinish } from "packages/launches/finished";
import { callable } from "./archived";
import { deployStore as store } from "./mongo-redis-store";

/**
 * The Deploys a user can pick for a Node, newest first: the current version
 * at each address of the Projects they may open, as `ownDeploys` says. A
 * Deploy without a pipeline output fed by a Flow is left out, as its Child
 * Launch would never finish, and so is a Deploy of an Archived Project, which
 * refuses calls (ADR 0042). Only the fields a Deploy Node shows are loaded,
 * and the `fields` (dotted paths) a caller adds.
 */
export async function listPickableDeploys(
  user: User,
  fields: string[] = []
): Promise<Deploy[]> {
  const deploys = await store.listCurrent(await ownDeploys(user), [
    "pipeline.outputs",
    "project._id",
    ...fields,
  ]);
  return (await callable(deploys)).filter(
    ({ pipeline }) => pipeline && canFinish({ pipeline })
  );
}
