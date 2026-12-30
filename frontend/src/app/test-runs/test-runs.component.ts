import { DatePipe } from "@angular/common";
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { RouterLink } from "@angular/router";
import { TuiButton, TuiIcon, TuiNotificationService } from "@taiga-ui/core";
import { TuiBadge, TuiSkeleton } from "@taiga-ui/kit";
import { catchError, EMPTY, filter, finalize, interval, switchMap } from "rxjs";
import { DisplayError } from "src/models/errors";
import { Project } from "src/models/project";
import { CHECK_LABELS } from "src/models/test-case";
import {
  TEST_STATUS_LABELS,
  TestResult,
  TestRun,
  TestRunStatus,
} from "src/models/test-run";
import { HttpService } from "src/services/http.service";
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
 * The Test Runs of a Project (ADR 0040): starts and stops a run, lists the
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
  private readonly notifications = inject(TuiNotificationService);
  private readonly destroyRef = inject(DestroyRef);

  readonly project = input.required<Project>();
  private readonly projectId = computed(() => this.project()._id);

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
      for (const result of run.results ?? []) {
        if (!latest.has(result.case)) {
          latest.set(result.case, result);
        }
      }
    }
    return latest;
  });

  constructor() {
    // another routed Project shows its own runs
    effect(() => {
      if (this.projectId()) {
        untracked(() => {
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
        switchMap(() => this.fetch().pipe(catchError(() => EMPTY))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((runs) => this.show(runs));
  }

  private get url() {
    return `projects/${this.projectId()}/test-runs`;
  }

  private fetch() {
    return this.http.get(this.url, { limit: RUNS_LIMIT });
  }

  private load() {
    const project = this.projectId();
    // an answer for a Project routed away from is dropped
    const current = () => this.projectId() === project;
    this.fetch()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (runs) => {
          if (current()) {
            this.error.set(null);
            this.show(runs);
          }
        },
        error: (err: DisplayError) => {
          if (current()) {
            this.error.set(err);
            this.loaded.set(true);
          }
        },
      });
  }

  private show(runs: unknown) {
    this.runs.set((runs as object[]).map((run) => toInstance(run, TestRun)));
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
    this.http
      .post(this.url, testCase ? { case: testCase } : {})
      .pipe(
        finalize(() => this.starting.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (plain) => {
          const run = toInstance(plain as object, TestRun);
          this.runs.update((runs) => [run, ...runs]);
          this.openedId.set(run._id);
          this.opened.set(run);
        },
        error: (err: DisplayError) => {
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
    this.openedId.set(null);
    this.opened.set(null);
  }

  private read(_id: string) {
    this.http
      .get(`${this.url}/${_id}`)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (plain) => {
          // another run was opened meanwhile
          if (this.openedId() === _id) {
            this.opened.set(toInstance(plain as object, TestRun));
          }
        },
        error: (err: DisplayError) => {
          if (this.openedId() === _id) {
            this.close();
            this.failed("Could not load the test run", err);
          }
        },
      });
  }

  /** Puts a run read in full in place of its listed and opened forms. */
  private replace(run: TestRun) {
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
