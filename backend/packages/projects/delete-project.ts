import mongo from "app/mongo";
import { ConflictError } from "types/errors";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { discardProjectDrafts } from "packages/deploy/drafts";
import { deployStore } from "packages/deploy/mongo-redis-store";
import { deleteProjectTestCases } from "packages/tests/test-cases";
import { testRunStore } from "packages/tests/mongo-run-store";
import { releaseScopes } from "./scope-claims";
import { forgetProjectScope } from "./scope-store";

/**
 * Deletes a Project with its Deploy Drafts, comments, Test Cases and Test
 * Runs; its
 * Deploys stay (ADR 0021). Only its owner and admins may (ADR 0012). Its
 * scope ids are given up for other Projects (ADR 0033), and its Deploys
 * launch without a Scope from then on (ADR 0034).
 * An Archived Project that still has Deploys is a ConflictError: without the
 * Project nothing would keep them switched off (ADR 0042).
 */
export async function deleteProject(currentUser: User, _id: string) {
  const project = await loadProject(currentUser, _id, "remove");
  if (project.archive && (await deployStore.projectAddresses(_id)).length > 0) {
    throw new ConflictError(
      "This project is archived and still has deploys, which would answer calls again: delete its deploys or unarchive it first"
    );
  }

  // Drafts first: a failure leaves the Project to delete again
  await discardProjectDrafts(_id);
  await mongo.projects.deleteOne({ _id });

  // after the Project: a failure leaves orphans for a sweep, never a Project
  // without its comments or Test Cases
  await mongo.projectComments.deleteMany({ project: _id });
  // nothing of a deleted Project saves again: no claim needs the grace
  await releaseScopes(_id, { grace: 0 });
  await forgetProjectScope(_id);
  // last: a failure here must not keep the Scope of a deleted Project
  await deleteProjectTestCases(_id);
  await testRunStore.removeProject(_id);
}
