import { ForbiddenError } from "types/errors";
import { Deploy } from "models/deploy";
import { deployStore as store } from "./mongo-redis-store";

/**
 * Throws ForbiddenError when the Deploy's Project is archived: its Deploys
 * stay where they are but answer no call until it is unarchived (ADR 0042).
 * A Deploy with no Project, or whose Project is gone, is callable.
 */
export async function checkCallable({ project, slug }: Deploy): Promise<void> {
  if (!project?._id) {
    return;
  }
  const archived = await store.archivedProjects([project._id]);
  if (archived.has(project._id)) {
    throw new ForbiddenError(
      `Deploy ${slug} can't be called: its project is archived`
    );
  }
}

/** The Deploys whose Project is not archived, in their order. */
export async function callable<T extends Deploy>(deploys: T[]): Promise<T[]> {
  const archived = await store.archivedProjects([
    ...new Set(deploys.flatMap(({ project }) => project?._id ?? [])),
  ]);
  return deploys.filter(({ project }) => !archived.has(project?._id));
}
