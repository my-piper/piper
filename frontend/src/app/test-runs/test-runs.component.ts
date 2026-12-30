import { DatePipe } from "@angular/common";
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { RouterLink } from "@angular/router";
import { TuiButton, TuiIcon, TuiNotificationService } from "@taiga-ui/core";
import { TuiBadge, TuiSkeleton } from "@taiga-ui/kit";
import {
  catchError,
  concatMap,
  EMPTY,
  filter,
  finalize,
  interval,
  of,
  switchMap,
  throwError,
} from "rxjs";
import { DisplayError } from "src/models/errors";
import { DeployDraft } from "src/models/deploy-draft";
import { Project } from "src/models/project";
import { CHECK_LABELS } from "src/models/test-case";
import {
  CANVAS_TARGET,
  draftTarget,
  TEST_STATUS_LABELS,
  TestResult,
  TestRun,
  TestRunStatus,
} from "src/models/test-run";
import { HttpService } from "src/services/http.service";
import { ProjectManager } from "src/services/project.manager";
import { toInstance } from "src/utils/models";

/** How often a running Test Run is read again. */
export const TEST_RUN_POLL_INTERVAL = 3000;

/** How many runs the tab reads: more than a target keeps. */
const RUNS_LIMIT = 50;

const APPEARANCES: Record<TestRunStatus, string> = {
  running: "info",
  passed: "positive",
  failed: "negative",
  stopped: "neutral",
};

/**
 * The Test Runs of a Project on one target, the saved Project or one of its
 * Deploy Drafts (ADR 0040): starts and stops a run, lists the
 * kept ones and shows one with the verdict of each Check. While a run is
 * running it is read again every TEST_RUN_POLL_INTERVAL.
 */
@Component({
  selector: "app-test-runs",
  templateUrl: "./test-runs.component.html",
  styleUrls: ["./test-runs.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, TuiBadge, TuiButton, TuiIcon, TuiSkeleton],
})
export class TestRunsComponent {
  private readonly http = inject(HttpService);
  private readonly projectManager = inject(ProjectManager);
  private readonly notifications = inject(TuiNotificationService);
  private readonly destroyRef = inject(DestroyRef);

  readonly project = input.required<Project>();
  private readonly projectId = computed(() => this.project()._id);
  /** The Deploy Draft the runs are made against; null for the saved Project. */
  readonly draft = input<DeployDraft | null>(null);
  private readonly target = computed(() => {
    const draft = this.draft();
    return draft ? draftTarget(draft._id) : CANVAS_TARGET;
  });
  /** What identifies the shown runs: another one shows its own. */
  private readonly scope = computed(
    () => `${this.projectId()} ${this.target()}`,
  );

  /** Emits when a run shows that the Draft was saved again since it was read. */
  readonly draftSaved = output<void>();

  readonly labels = TEST_STATUS_LABELS;
  readonly appearances = APPEARANCES;
  readonly checkLabels = CHECK_LABELS;

  /** The kept runs, newest first, each with the short form of its results. */
  readonly runs = signal<TestRun[]>([]);
  readonly loaded = signal(false);
  readonly error = signal<DisplayError | null>(null);

  /** The run in progress, if any: a target runs one at a time. */
  readonly running = computed(
    () => this.runs().find(({ status }) => status === "running") ?? null,
  );
  /** Whether a run is being started, and of which case ("" for all). */
  readonly starting = signal<string | null>(null);
  readonly stopping = signal(false);
  /** Whether nothing can be started now. */
  readonly busy = computed(() => !!this.running() || this.starting() !== null);

  /** The run shown in full, and its id while it loads. */
  readonly opened = signal<TestRun | null>(null);
  readonly openedId = signal<string | null>(null);

  /** The latest result of each Test Case, by the case's id. */
  readonly latest = computed(() => {
    const latest = new Map<string, TestResult>();
    for (const run of this.runs()) {
      // a run on an earlier save of the Draft says nothing of this one
      if (this.outdated(run)) {
        continue;
      }
      for (const result of run.results ?? []) {
        if (!latest.has(result.case)) {
          latest.set(result.case, result);
        }
      }
    }
    return latest;
  });

  /**
   * Counts what makes an answer on its way stale: `shown` each time the runs
   * are replaced or the Project changes, `reads` each time a run is read or
   * replaced in full. An answer asked for under an older count is dropped.
   */
  private shown = 0;
  private reads = 0;

  constructor() {
    // another routed Project, or another target, shows its own runs
    effect(() => {
      if (this.scope()) {
        untracked(() => {
          this.shown++;
          this.loaded.set(false);
          this.runs.set([]);
          this.close();
          this.load();
        });
      }
    });

    interval(TEST_RUN_POLL_INTERVAL)
      .pipe(
        filter(() => !!this.running()),
        switchMap(() => {
          const asked = this.shown;
          return this.fetch().pipe(
            filter(() => asked === this.shown),
            catchError(() => EMPTY),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((runs) => this.show(runs));
  }

  private get url() {
    return `projects/${this.projectId()}/test-runs`;
  }

  private fetch() {
    return this.http.get(this.url, {
      limit: RUNS_LIMIT,
      target: this.target(),
    });
  }

  /**
   * Whether the run was made against an earlier save of the Draft shown: it
   * no longer speaks for the Draft.
   */
  outdated({ draft }: TestRun): boolean {
    const current = this.draft();
    return (
      !!draft &&
      !!current &&
      // a newer one means the Draft was saved again since the tab read it
      new Date(draft.draftedAt).getTime() <
        new Date(current.draftedAt).getTime()
    );
  }

  private load() {
    // an answer overtaken by a newer list, a started run or another Project
    // is dropped
    const asked = ++this.shown;
    this.fetch()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (runs) => {
          if (asked === this.shown) {
            this.error.set(null);
            this.show(runs);
          }
        },
        error: (err: DisplayError) => {
          if (asked === this.shown) {
            this.error.set(err);
            this.loaded.set(true);
          }
        },
      });
  }

  private show(runs: unknown) {
    this.runs.set((runs as object[]).map((run) => toInstance(run, TestRun)));
    // a run on a later save than the Draft shown: the Draft was saved again
    const current = this.draft();
    if (
      current &&
      this.runs().some(
        ({ draft }) =>
          draft &&
          new Date(draft.draftedAt).getTime() >
            new Date(current.draftedAt).getTime(),
      )
    ) {
      this.draftSaved.emit();
    }
    this.loaded.set(true);
    // the opened run follows its state while it runs, and its end
    const opened = this.opened();
    const listed = this.runs().find(({ _id }) => _id === this.openedId());
    if (listed && (!opened || opened.status === "running")) {
      this.read(listed._id);
    }
  }

  /** How many cases of the run passed, of how many. */
  summary({ results = [] }: TestRun): string {
    const passed = results.filter(({ status }) => status === "passed").length;
    return `${passed} of ${results.length} passed`;
  }

  /** Starts a run of every Test Case, or of the one named. */
  start(testCase?: string) {
    if (this.busy()) {
      return;
    }
    this.starting.set(testCase ?? "");
    const project = this.scope();
    const url = this.url;
    const draft = this.draft();
    const body = {
      ...(testCase ? { case: testCase } : {}),
      ...(draft ? { draft: draft._id } : {}),
    };
    // the backend runs the saved Project: pending edits are saved first, and
    // a failed save starts nothing. A Draft is frozen and needs no save
    (draft ? of(true) : this.projectManager.flush())
      .pipe(
        concatMap((saved) =>
          saved
            ? this.http.post(url, body)
            : throwError(
                () =>
                  new Error(
                    "The project's last changes could not be saved: save them, then try again.",
                  ),
              ),
        ),
        finalize(() => this.starting.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (plain) => {
          if (this.scope() !== project) {
            return;
          }
          const run = toInstance(plain as object, TestRun);
          // a list asked for before the run existed would drop it
          this.shown++;
          this.reads++;
          this.runs.update((runs) => [run, ...runs]);
          this.loaded.set(true);
          this.openedId.set(run._id);
          this.opened.set(run);
        },
        error: (err: DisplayError) => {
          if (this.scope() !== project) {
            return;
          }
          this.failed("Could not start the test run", err);
          // another session may have started one
          this.load();
        },
      });
  }

  stop() {
    const run = this.running();
    if (!run || this.stopping()) {
      return;
    }
    this.stopping.set(true);
    this.http
      .post(`${this.url}/${run._id}/stop`, {})
      .pipe(
        finalize(() => this.stopping.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (plain) => this.replace(toInstance(plain as object, TestRun)),
        error: (err: DisplayError) =>
          this.failed("Could not stop the test run", err),
      });
  }

  /** Shows a run in full, or hides the one shown. */
  toggle({ _id }: TestRun) {
    if (this.openedId() === _id) {
      this.close();
      return;
    }
    this.openedId.set(_id);
    this.opened.set(null);
    this.read(_id);
  }

  private close() {
    this.reads++;
    this.openedId.set(null);
    this.opened.set(null);
  }

  private read(_id: string) {
    const asked = ++this.reads;
    this.http
      .get(`${this.url}/${_id}`)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (plain) => {
          // another run was opened, or this one read again, meanwhile
          if (asked === this.reads && this.openedId() === _id) {
            this.opened.set(toInstance(plain as object, TestRun));
          }
        },
        error: (err: DisplayError) => {
          if (asked === this.reads && this.openedId() === _id) {
            this.close();
            this.failed("Could not load the test run", err);
          }
        },
      });
  }

  /** Puts a run read in full in place of its listed and opened forms. */
  private replace(run: TestRun) {
    this.shown++;
    this.reads++;
    this.runs.update((runs) =>
      runs.map((listed) => (listed._id === run._id ? run : listed)),
    );
    if (this.openedId() === run._id) {
      this.opened.set(run);
    }
  }

  private failed(label: string, err: DisplayError) {
    this.notifications
      .open(err.message, { label, appearance: "negative" })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe();
  }
}
