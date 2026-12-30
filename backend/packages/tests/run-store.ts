import mongo from "app/mongo";
import { draftTarget } from "models/test-run";

// What other packages do to stored Test Runs. It imports no package, so the
// packages the Test Runs service itself uses (Deploy Drafts) can call it.

/** Deletes every Test Run of a Project that is being deleted. */
export async function deleteProjectTestRuns(project: string) {
  await mongo.testRuns.deleteMany({ project });
}

/**
 * Deletes the Test Runs made against a Project's Deploy Draft, as discarding
 * or publishing the Draft does (ADR 0040). A run still running is deleted
 * too: its Launches end on their own and find no case to judge.
 */
export async function deleteDraftTestRuns(project: string, draftId: string) {
  await mongo.testRuns.deleteMany({ project, target: draftTarget(draftId) });
}
