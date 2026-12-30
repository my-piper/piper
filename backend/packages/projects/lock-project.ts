import mongo from "app/mongo";
import { toPlain } from "utils/transform";
import { ProjectLock } from "models/project";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { withUserNames } from "packages/users/user-names";
import { ForbiddenError } from "types/errors";
import { isAdmin } from "utils/roles";

// a Project the user may not edit looks missing before the role is checked
function checkLockAdmin(user: User) {
  if (!isAdmin(user)) {
    throw new ForbiddenError("Only an admin can lock or unlock a project");
  }
}

/**
 * Locks a Project so that only admins may deploy or delete it (ADR 0019),
 * delete its live Deploys (ADR 0038) or change its Test Cases (ADR 0041).
 * Only admins lock; locking a locked Project keeps its first lock. Returns the
 * lock.
 */
export async function lockProject(
  currentUser: User,
  _id: string
): Promise<ProjectLock> {
  const project = await loadProject(currentUser, _id, "edit");
  checkLockAdmin(currentUser);
  if (project.lock) {
    return (await withUserNames([project.lock]))[0];
  }

  const lock = new ProjectLock({
    createdBy: new User({ _id: currentUser._id }),
    createdAt: new Date(),
  });
  await mongo.projects.updateOne(
    { _id, lock: { $exists: false } },
    { $set: { lock: toPlain(lock) } }
  );
  return (await withUserNames([lock]))[0];
}

/** Clears an admin's lock on a Project; only admins unlock (ADR 0019). */
export async function unlockProject(currentUser: User, _id: string) {
  await loadProject(currentUser, _id, "edit");
  checkLockAdmin(currentUser);

  await mongo.projects.updateOne({ _id }, { $unset: { lock: "" } });
}
