import { toInstance, toPlain, validate } from "utils/transform";
import { ConflictError, DataError, NotFoundError } from "types/errors";
import { Deploy } from "models/deploy";
import { DeployDraft } from "models/deploy-draft";
import { DeployRequest } from "models/deploy-request";
import { User } from "models/user";
import { checkUnarchived, loadProject } from "packages/access/projects";
import { DeployTests } from "models/test-gate";
import { draftTarget } from "models/test-run";
import { draftTests } from "packages/tests/gate";
import { testRunStore } from "packages/tests/mongo-run-store";
import { withUserNames } from "packages/users/user-names";
import { checkAdmin } from "utils/roles";
import { DeployAddress } from "./address";
import { checkAddress } from "./claim";
import { addressOf, goLive, snapshot, view } from "./deploys";
import { deployStore as store } from "./mongo-redis-store";

// Deploy Drafts (#751, ADR 0021): whoever may deploy a Project prepares a
// Draft with what it changes, also on a locked Project; it is tested by Test
// Runs, from the web app only (ADR 0040), and published by whoever may deploy the Project, on a locked
// one an admin. A Draft is never live: it is kept apart from the Deploys, so
// the HTTP API, MCP, Deploy Nodes and Child Launches never find it.

// the fields of a Project a Draft freezes, besides the access fields
const SNAPSHOT_FIELDS = {
  _id: 1,
  title: 1,
  pipeline: 1,
  launchRequest: 1,
  environment: 1,
} as const;

/**
 * A Draft as the web app shows it: Secret Variables of its Environment are
 * placeholders and its Project names no owner, as `view` shows a Deploy.
 */
export function viewDraft(draft: DeployDraft): DeployDraft {
  const { environment, project } = view(toInstance(toPlain(draft), Deploy));
  return new DeployDraft({ ...draft, environment, project });
}

/**
 * Prepares the Draft of a Project at the request's address, replacing the
 * Draft the Project has there; the live Deploy there is untouched. A Draft
 * claims its address as a Deploy does (#708): another Project's address is a
 * ConflictError. Allowed to whoever may deploy the Project, locked or not,
 * at an address they may claim for it (`checkAddress`).
 */
export async function prepareDraft(
  currentUser: User | undefined,
  projectId: string,
  body: object
): Promise<DeployDraft> {
  const project = await loadProject(
    currentUser,
    projectId,
    "draft",
    SNAPSHOT_FIELDS
  );

  const request = toInstance(body, DeployRequest);
  await validate(request);
  await checkAddress(currentUser, project._id, request);

  const draft = new DeployDraft({
    ...snapshot(project, request),
    prefix: request.prefix || null,
    draftedBy: new User({ _id: currentUser._id }),
    draftedAt: new Date(),
  });
  const address = addressOf(draft);
  // a Draft new at its address starts with no Test Runs: those a discarded
  // or published one left behind, when their cleanup failed, go now
  if (!(await store.getDraft(address))) {
    await testRunStore.removeTarget({
      project: project._id,
      target: draftTarget(draft._id),
    });
  }
  await store.saveDraft(address, project._id, toPlain(draft));
  return viewDraft(draft);
}

/** Sets on each Draft what its Project's Test Cases say about it. */
export async function withTests(drafts: DeployDraft[]): Promise<DeployDraft[]> {
  await Promise.all(
    drafts.map(async (draft) => {
      const tests = await draftTests(draft.project._id, draft);
      if (tests) {
        draft.tests = tests;
      }
    })
  );
  return drafts;
}

/**
 * The Drafts of a Project the user may view, newest first, each with whether
 * its address answers with a Deploy now, which the Draft would replace.
 */
export async function listProjectDrafts(
  currentUser: User | undefined,
  projectId: string
): Promise<DeployDraft[]> {
  await loadProject(currentUser, projectId, "view");
  const drafts = await store.listDrafts({ project: projectId });
  await Promise.all(
    drafts.map(async (draft) => {
      const at = await store.getAddress(addressOf(draft));
      draft.deployed = !!at?.current;
    })
  );
  return await withUserNames(await withTests(drafts));
}

/** How many Drafts a page of every Project's Drafts holds by default. */
export const DRAFTS_PAGE_SIZE = 20;

export type DraftsFilter = {
  // the `_id` of the last Draft of the page before
  cursor?: string;
  // the page size, DRAFTS_PAGE_SIZE by default
  limit?: number;
};

/**
 * A page of the Drafts awaiting publish across every Project, newest drafted
 * first; a page shorter than its size is the last one (ADR 0028). For
 * admins only.
 */
export async function listAllDrafts(
  currentUser: User | undefined,
  { cursor, limit = DRAFTS_PAGE_SIZE }: DraftsFilter = {}
): Promise<DeployDraft[]> {
  checkAdmin(currentUser);
  return await withUserNames(
    await withTests(
      await store.listDrafts({ ...(cursor && { after: cursor }), limit })
    )
  );
}

/** How many Drafts await publish across every Project. For admins only. */
export async function countAllDrafts(
  currentUser: User | undefined
): Promise<number> {
  checkAdmin(currentUser);
  return await store.countDrafts();
}

/**
 * The Draft of the Project at the address, or NotFoundError when the Project
 * has none there; checking access to the Project is the caller's.
 */
export async function draftOf(
  projectId: string,
  address: DeployAddress
): Promise<DeployDraft> {
  const draft = await store.getDraft(addressOf(address));
  if (!draft || draft.project?._id !== projectId) {
    throw new NotFoundError(`Draft ${address.slug} is not found`);
  }
  return draft;
}

/** A Draft of a Project the user may view, as `viewDraft` shows it. */
export async function getDraft(
  currentUser: User | undefined,
  projectId: string,
  address: DeployAddress
): Promise<DeployDraft> {
  await loadProject(currentUser, projectId, "view");
  const [draft] = await withUserNames(
    await withTests([await draftOf(projectId, address)])
  );
  return viewDraft(draft);
}

/**
 * Publishes a Draft: what was reviewed becomes a new version of the Deploy
 * at its address and its current one (ADR 0023), and the Draft is gone. The Project is not frozen
 * again. Allowed to whoever may deploy the Project, whatever the Draft's
 * prefix (#775): on a locked Project only admins (ADR 0019).
 * The caller names the Draft it reviewed by its `draftedAt`: a Draft saved
 * again since is a ConflictError, so a review never publishes a later change,
 * and a Draft saved during the publish is kept.
 * A Draft of a Project with Test Cases is published only when its tests
 * passed (`draftTests`, ADR 0040); with `override` an admin publishes it
 * anyway. Either way the version keeps what the tests said.
 */
export async function publishDraft(
  currentUser: User | undefined,
  projectId: string,
  address: DeployAddress,
  { draftedAt, override }: { draftedAt?: unknown; override?: unknown }
): Promise<Deploy> {
  // nothing of an Archived Project goes live (ADR 0042)
  checkUnarchived(await loadProject(currentUser, projectId, "deploy"));
  // the Draft holds its address for the Project, so the address is the
  // Project's: whoever may deploy the Project may publish it (#775)
  const draft = await draftOf(projectId, address);
  if (typeof draftedAt !== "string" || !draftedAt) {
    throw new DataError("Name the Draft you reviewed by its draftedAt");
  }
  if (new Date(draftedAt).getTime() !== new Date(draft.draftedAt).getTime()) {
    throw new ConflictError(
      "This Draft was saved again since you opened it: review it again"
    );
  }

  const tests = await draftTests(projectId, draft);
  const overridden = !!tests && tests.status !== "passed";
  if (overridden) {
    if (override !== true) {
      throw new DataError(
        `${tests.reason}: a draft is published once the project's tests passed on it`
      );
    }
    // an override is an admin's, whoever may deploy the Project
    checkAdmin(currentUser);
  }

  const deploy = await goLive(
    new Deploy({
      ...toInstance(toPlain(draft), Deploy),
      ...(tests && {
        tests: new DeployTests({
          status: tests.status,
          ranAt: tests.ranAt,
          passed: tests.passed,
          total: tests.total,
          ...(overridden && { override: true }),
        }),
      }),
      prefix: draft.prefix as string,
      deployedAt: new Date(),
      deployedBy: new User({ _id: currentUser._id }),
    })
  );
  const removed = await store.removeDraft(
    addressOf(draft),
    projectId,
    draft.draftedAt
  );
  // a Draft saved during the publish is kept, and its Test Runs with it
  if (removed) {
    await testRunStore.removeTarget({
      project: projectId,
      target: draftTarget(draft._id),
    });
  }
  return deploy;
}

/**
 * Discards a Draft; the live Deploy at its address stays. Allowed to whoever
 * may draft the Project, whatever the Draft's prefix (#775).
 */
export async function discardDraft(
  currentUser: User | undefined,
  projectId: string,
  address: DeployAddress
): Promise<void> {
  await loadProject(currentUser, projectId, "draft");
  const draft = await draftOf(projectId, address);
  // its Test Runs first: a failure leaves the Draft, to discard again
  await testRunStore.removeTarget({
    project: projectId,
    target: draftTarget(draft._id),
  });
  await store.removeDraft(addressOf(draft), projectId);
}

/**
 * Discards every Draft of a Project, as deleting it does: a Draft is never
 * live, so nothing depends on it, unlike the Project's Deploys, which stay.
 */
export async function discardProjectDrafts(projectId: string): Promise<void> {
  await store.removeProjectDrafts(projectId);
}
