import mongo from "app/mongo";
import { toPlain } from "utils/transform";
import { ProjectArchive } from "models/project";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { deployStore } from "packages/deploy/mongo-redis-store";
import { withUserNames } from "packages/users/user-names";

/** What archiving a Project takes out of service. */
export type ArchiveEffect = {
  /** How many Deploy addresses of the Project stop answering calls. */
  deploys: number;
};

/**
 * What archiving the Project would switch off, for whoever may archive it
 * to confirm first (ADR 0042).
 */
export async function archiveEffect(
  currentUser: User,
  _id: string
): Promise<ArchiveEffect> {
  await loadProject(currentUser, _id, "archive");
  return { deploys: (await deployStore.projectAddresses(_id)).length };
}

/**
 * Archives a Project (ADR 0042): the Projects list hides it unless asked for
 * and calls of its Deploys are refused, while the Deploys, their versions
 * and addresses stay as they are. Whoever may deploy the Project archives
 * it, on a locked one only admins. Archiving an Archived Project keeps its
 * first archive. Returns the archive.
 */
export async function archiveProject(
  currentUser: User,
  _id: string
): Promise<ProjectArchive> {
  const project = await loadProject(currentUser, _id, "archive");
  if (project.archive) {
    return (await withUserNames([project.archive]))[0];
  }

  const archive = new ProjectArchive({
    createdBy: new User({ _id: currentUser._id }),
    createdAt: new Date(),
  });
  await mongo.projects.updateOne(
    { _id, archive: { $exists: false } },
    { $set: { archive: toPlain(archive) } }
  );
  return (await withUserNames([archive]))[0];
}

/**
 * Unarchives a Project: it is listed again and its Deploys answer calls at
 * once. Whoever may archive it unarchives it.
 */
export async function unarchiveProject(currentUser: User, _id: string) {
  await loadProject(currentUser, _id, "archive");

  await mongo.projects.updateOne({ _id }, { $unset: { archive: "" } });
}
