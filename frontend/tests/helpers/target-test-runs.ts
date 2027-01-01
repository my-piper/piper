import { HttpTestingController } from "@angular/common/http/testing";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { of } from "rxjs";
import { DeployDraft } from "src/models/deploy-draft";
import { ProjectManager } from "src/services/project.manager";
import { toInstance } from "src/utils/models";
import { TargetTestRuns } from "src/utils/target-test-runs";
import {
  PROJECT_A_ID,
  testResultPlain,
  testRunPlain,
  userPlain,
} from "../fixtures/plain";
import { seedAuthorization } from "./config";
import { configureAppTestingModule } from "./editor";

export const RUNS_URL = `/api/projects/${PROJECT_A_ID}/test-runs`;
export const RUN_ID = "01JTESTRUN00000000000000AA";
export const DRAFT_ID = "team/summarizer";

/** A Test Run of one case, in progress. */
export function runningPlain() {
  return testRunPlain({
    status: "running",
    finishedAt: undefined,
    results: [
      testResultPlain({
        status: "running",
        checkResults: undefined,
        finishedAt: undefined,
      }),
    ],
  });
}

/** A Test Run made on the Draft as it was saved at `draftedAt`. */
export function draftRunPlain(draftedAt: string, _id = RUN_ID) {
  return testRunPlain({
    _id,
    target: `draft:${DRAFT_ID}`,
    draft: { prefix: "team", slug: "summarizer", draftedAt },
  });
}

/**
 * The Test Runs of project A, with the request that lists them open: those of
 * the Draft saved at `draftedAt` when given, else of the saved Project.
 */
export function setupRuns(draftedAt?: string) {
  vi.useFakeTimers();
  seedAuthorization(userPlain());
  configureAppTestingModule([]);
  // pending edits of the Project are saved before a run starts
  const flush = vi
    .spyOn(TestBed.inject(ProjectManager), "flush")
    .mockReturnValue(of(true));
  const project = signal(PROJECT_A_ID);
  const known = signal(true);
  const draft = signal<DeployDraft | null>(
    draftedAt
      ? toInstance(
          { _id: DRAFT_ID, prefix: "team", slug: "summarizer", draftedAt },
          DeployDraft,
        )
      : null,
  );
  const onDraftSaved = vi.fn();
  const onFailure = vi.fn();
  const runs = TestBed.runInInjectionContext(
    () =>
      new TargetTestRuns({ project, draft, known, onDraftSaved, onFailure }),
  );
  TestBed.tick();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain()));
  const get = (url: string) =>
    controller.expectOne((r) => r.method === "GET" && r.url === url);

  return {
    runs,
    controller,
    flush,
    project,
    draft,
    known,
    onDraftSaved,
    /** Called with the label and the error of what failed. */
    onFailure,
    /** The open request that lists the runs. */
    list: () => get(RUNS_URL),
    /** The open request that reads one run in full. */
    one: (id = RUN_ID) => get(`${RUNS_URL}/${id}`),
    /** The open request that starts a run. */
    post: () =>
      controller.expectOne((r) => r.method === "POST" && r.url === RUNS_URL),
  };
}
