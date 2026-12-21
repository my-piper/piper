import { ProjectScope } from "models/project-scope";
import { RunScope } from "models/run-scope";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { liveState } from "packages/launches/live-state";
import { scopeLimitSet } from "packages/launches/scope";
import { createLogger } from "utils/logger";
import { usingScope } from "./scope-claims";
import {
  readProjectScope,
  scopeSharedBeyond,
  writeProjectScope,
} from "./scope-store";

const logger = createLogger("project-scope");

/**
 * The concurrency Scope a Launch of a Deploy of the Project runs in, as the
 * Project has it now, or undefined when it has none, is gone, or the Deploy
 * has no Project (ADR 0034).
 */
export async function projectScope(
  project: string | undefined | null
): Promise<RunScope | undefined> {
  const scope = project ? await readProjectScope(project) : null;
  return scope
    ? new RunScope({
        id: scope.id,
        activated: true,
        maxConcurrent: scope.maxConcurrent,
      })
    : undefined;
}

/**
 * Saves a Project's concurrency Scope, or clears it with null, for whoever
 * may deploy the Project (ADR 0012; a locked one only admins, ADR 0019). It
 * applies at once (ADR 0034): the next Launch of any of its Deploys runs in
 * it, the Scope takes the new limit, and the Launches waiting in it that fit
 * under a raised limit are woken. A Scope the Project leaves, by a new id or
 * none, becomes unlimited, so its waiting Launches start, unless another
 * Project still has it. A scope id belongs to the first Project that saves
 * it: another Project's id is a ConflictError, except for admins (ADR 0033).
 * Returns the saved Scope, null when cleared.
 */
export async function saveProjectScope(
  currentUser: User | undefined,
  projectId: string,
  scope: ProjectScope | null
): Promise<ProjectScope | null> {
  const project = await loadProject(currentUser, projectId, "deploy", {
    scope: 1,
  });
  const before = project.scope;

  await usingScope(currentUser, project._id, scope?.id, () =>
    writeProjectScope(project._id, scope, currentUser)
  );

  if (
    before?.id &&
    before.id !== scope?.id &&
    !(await scopeSharedBeyond(before.id, project._id))
  ) {
    await setLimit(before.id, 0);
  }
  if (scope) {
    await setLimit(scope.id, scope.maxConcurrent);
  }
  return scope ? new ProjectScope(scope) : null;
}

// Sets the limit of a Scope that has Launches and wakes the ones a raise lets
// in. A failure here only leaves the Launches to follow the new limit at their
// next look, at least every minute (ADR 0031), or at the next new Launch.
async function setLimit(scope: string, maxConcurrent: number) {
  try {
    const change = await liveState.setScopeLimit(scope, maxConcurrent);
    if (change) {
      await scopeLimitSet(scope, change);
    }
  } catch (err) {
    logger.warn(`Could not set the limit of scope ${scope}: ${err}`);
  }
}
