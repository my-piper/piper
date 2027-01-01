import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import { takeUntilDestroyed, toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { TuiTable } from "@taiga-ui/addon-table";
import {
  TuiButton,
  TuiDialogService,
  TuiHint,
  TuiNotificationService,
} from "@taiga-ui/core";
import { TuiBadge, TuiButtonLoading, TuiSkeleton } from "@taiga-ui/kit";
import escape from "lodash/escape";
import { delay, finalize, map } from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import { DeployDraft, draftAddress } from "src/models/deploy-draft";
import { DisplayError } from "src/models/errors";
import { accessOf, Project } from "src/models/project";
import { CHECK_LABELS, TestCase } from "src/models/test-case";
import {
  TEST_STATUS_APPEARANCES,
  TEST_STATUS_LABELS,
} from "src/models/test-run";
import { HttpService } from "src/services/http.service";
import { confirmDelete } from "src/utils/confirm-delete";
import { CursorPager } from "src/utils/cursor-pager";
import { toInstance } from "src/utils/models";
import { TargetTestRuns } from "src/utils/target-test-runs";
import { LoadMoreComponent } from "../load-more/load-more.component";
import { RoutedDialogComponent } from "../routed-dialog/routed-dialog.component";
import { TestCaseComponent } from "../test-case/test-case.component";
import { TestRunsComponent } from "../test-runs/test-runs.component";

/** How many Test Cases a Project may hold (`packages/tests/test-cases.ts`). */
export const MAX_TEST_CASES = 50;

/**
 * The Project's Tests tab (ADR 0040): its Test Cases, each saved inputs of
 * the pipeline with Checks on its outputs, and below them its Test Runs. A
 * runs target the saved Project or, with `?draft=<id>`, one of its Deploy
 * Drafts. A case opens in a dialog on a child route. Whoever can't edit the Project,
 * or isn't an admin on a locked one (ADR 0041), only reads the cases; whoever may launch it runs them.
 */
@Component({
  selector: "app-project-tests",
  templateUrl: "./project-tests.component.html",
  styleUrls: ["./project-tests.component.scss"],
  imports: [
    LoadMoreComponent,
    RoutedDialogComponent,
    RouterLink,
    TestRunsComponent,
    TuiBadge,
    TuiButton,
    TuiButtonLoading,
    TuiHint,
    TuiSkeleton,
    TuiTable,
  ],
})
export class ProjectTestsComponent {
  private readonly http = inject(HttpService);
  private readonly dialogs = inject(TuiDialogService);
  private readonly notifications = inject(TuiNotificationService);
  private readonly destroyRef = inject(DestroyRef);

  readonly project = input.required<Project>();

  /** The `_id` of the Deploy Draft the runs target, from `?draft=`. */
  private readonly draftId = toSignal(
    inject(ActivatedRoute).queryParamMap.pipe(
      map((query) => query.get("draft")),
    ),
    { initialValue: null },
  );
  /** The Project's Deploy Drafts: each can be the target of the runs. */
  readonly drafts = signal<DeployDraft[]>([]);
  /** Whether the Drafts were read, so a named Draft can be told missing. */
  readonly draftsLoaded = signal(false);
  /**
   * The Draft the runs target, or null for the saved Project: also when the
   * Draft the link names is gone.
   */
  readonly draft = computed(
    () => this.drafts().find(({ _id }) => _id === this.draftId()) ?? null,
  );
  /** Whether the Drafts could not be read. */
  readonly draftsError = signal(false);
  /**
   * Whether the target is known: a named Draft waits for the Drafts, and
   * without them nothing runs, so a failed read never turns a run on a Draft
   * into one on the saved Project.
   */
  readonly targetKnown = computed(
    () => !this.draftId() || (this.draftsLoaded() && !this.draftsError()),
  );
  /** Whether the Draft the link names can't be told for a failed read. */
  readonly targetFailed = computed(
    () => !!this.draftId() && this.draftsError(),
  );
  readonly addressOf = draftAddress;
  readonly labels = TEST_STATUS_LABELS;
  readonly appearances = TEST_STATUS_APPEARANCES;

  private readonly projectId = computed(() => this.project()._id);
  readonly canEdit = computed(() => accessOf(this.project()).editTests);
  /** Whether only the Project's lock keeps the user from changing its tests. */
  readonly lockedForMe = computed(() => accessOf(this.project()).locked);

  /** Whoever may launch the Project may run its tests and stop a run. */
  readonly canRun = computed(() => accessOf(this.project()).launch);

  private readonly dialog = viewChild.required(RoutedDialogComponent);
  /** The Test Runs on the target: the run buttons act on them. */
  readonly runs = new TargetTestRuns({
    project: this.projectId,
    draft: this.draft,
    known: this.targetKnown,
    onDraftSaved: () => this.loadDrafts(true),
    onFailure: (label, { message }) =>
      this.notifications
        .open(message, { label, appearance: "negative" })
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(),
  });

  readonly error = signal<DisplayError | null>(null);
  /** Whether a load has finished at least once, so an empty list is real. */
  readonly loaded = signal(false);

  // the cursor of the next page is the `_id` of the last case listed
  readonly pager = new CursorPager<TestCase>({
    limit: MAX_TEST_CASES,
    cursorOf: (testCase) => testCase._id,
    fetch: (cursor, limit) =>
      this.http
        .get(`projects/${this.projectId()}/test-cases`, {
          limit,
          ...(cursor && { cursor }),
        })
        .pipe(
          delay(UI_DELAY),
          map((arr) => (arr as object[]).map((e) => toInstance(e, TestCase))),
        ),
    onPage: () => {
      this.error.set(null);
      this.loaded.set(true);
    },
    onError: (err) => this.error.set(err),
  });
  readonly cases = this.pager.items;
  readonly loading = this.pager.loading;

  /** A Project holds at most MAX_TEST_CASES; the backend refuses more. */
  readonly full = computed(() => this.cases().length >= MAX_TEST_CASES);
  readonly limit = MAX_TEST_CASES;

  /** The ids of the cases being deleted. */
  readonly deleting = signal<ReadonlySet<string>>(new Set());

  constructor() {
    // another routed Project shows its own cases
    effect(() => {
      if (this.projectId()) {
        untracked(() => {
          this.loaded.set(false);
          this.pager.reload();
          this.loadDrafts();
        });
      }
    });
  }

  /**
   * Reads the Project's Drafts. `quietly` keeps the ones shown until the
   * answer, for a Draft that was saved again.
   */
  loadDrafts(quietly = false) {
    const project = this.projectId();
    if (!quietly) {
      this.drafts.set([]);
      this.draftsLoaded.set(false);
    }
    this.draftsError.set(false);
    this.http
      .get(`projects/${project}/drafts`)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (drafts) => {
          if (this.projectId() === project) {
            this.drafts.set(
              (drafts as object[]).map((d) => toInstance(d, DeployDraft)),
            );
            this.draftsLoaded.set(true);
          }
        },
        error: () => {
          if (this.projectId() === project && !quietly) {
            this.draftsError.set(true);
            this.draftsLoaded.set(true);
          }
        },
      });
  }

  /** What a case checks, in a few words. */
  checksOf({ checks }: TestCase): string {
    if (!checks?.length) {
      return "The launch ends without an error";
    }
    return checks
      .map(
        ({ output, kind }) => `${output}: ${CHECK_LABELS[kind].toLowerCase()}`,
      )
      .join(", ");
  }

  /**
   * What of the query outlives the editor: the chosen Draft, not the launch
   * a case was drafted from.
   */
  readonly keptQuery = ["draft"] as const;

  /** Closes the routed editor on Cancel, and shows what it saved. */
  routed(content: unknown) {
    if (content instanceof TestCaseComponent) {
      content.cancelled.subscribe(() => this.dialog().close());
      content.saved.subscribe((saved) => {
        this.dialog().close();
        if (!this.loaded()) {
          // the list never loaded: read it, now with the saved case
          this.pager.reload();
          return;
        }
        this.cases.update((cases) =>
          cases.some(({ _id }) => _id === saved._id)
            ? cases.map((c) => (c._id === saved._id ? saved : c))
            : [saved, ...cases],
        );
      });
    }
  }

  confirmRemove(testCase: TestCase) {
    confirmDelete(
      this.dialogs,
      "Delete test case?",
      `Delete «${escape(testCase.name)}»? Test runs made so far keep its results.`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.remove(testCase));
  }

  private remove({ _id }: TestCase) {
    this.deleting.update((ids) => new Set(ids).add(_id));
    this.http
      .delete(`projects/${this.project()._id}/test-cases/${_id}`)
      .pipe(
        delay(UI_DELAY),
        finalize(() =>
          this.deleting.update((ids) => {
            const rest = new Set(ids);
            rest.delete(_id);
            return rest;
          }),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () =>
          this.cases.update((cases) => cases.filter((c) => c._id !== _id)),
        error: (err: DisplayError) =>
          this.notifications
            .open(err.message, {
              label: "Could not delete the test case",
              appearance: "negative",
            })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(),
      });
  }
}
