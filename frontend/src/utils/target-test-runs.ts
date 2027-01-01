import {
  DestroyRef,
  Signal,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  Observable,
  catchError,
  defer,
  EMPTY,
  filter,
  finalize,
  interval,
  map,
  switchMap,
} from "rxjs";
import { DeployDraft } from "src/models/deploy-draft";
import { DisplayError } from "src/models/errors";
import {
  CANVAS_TARGET,
  draftTarget,
  TestResult,
  TestRun,
} from "src/models/test-run";
import { HttpService } from "src/services/http.service";
import { ProjectManager } from "src/services/project.manager";
import { toInstance } from "src/utils/models";

/** How often a running Test Run is read again. */
export const TEST_RUN_POLL_INTERVAL = 3000;

/** How many runs are read: more than a target keeps. */
const RUNS_LIMIT = 50;

export interface TargetTestRunsOptions {
  /** The `_id` of the Project whose Test Cases run. */
  project: Signal<string>;
  /** The Deploy Draft the runs are made against; null for the saved Project. */
  draft: Signal<DeployDraft | null>;
  /** Whether the target is known; until then there are no runs to read. */
  known: Signal<boolean>;
  /** Called when a run shows that the Draft was saved again since it was read. */
  onDraftSaved: () => void;
  /** Called when something the user asked for failed: `label` says what. */
  onFailure: (label: string, error: DisplayError) => void;
}

/**
 * The Test Runs of a Project on one target, the saved Project or one of its
 * Deploy Drafts (ADR 0040): lists the kept ones, holds the one opened, starts
 * and stops a run, and tells the latest verdict of each Test Case. While a run
 * is running it is read again every TEST_RUN_POLL_INTERVAL. Another Project or
 * target starts over with its own runs, and an answer that something newer
 * overtook is dropped.
 *
 * Create it in an injection context (a field initializer): it stops when its
 * owner is destroyed.
 */
export class TargetTestRuns {
  private readonly http = inject(HttpService);
  private readonly projectManager = inject(ProjectManager);
  private readonly destroyRef = inject(DestroyRef);

  private readonly state = {
    runs: signal<TestRun[]>([]),
    loaded: signal(false),
    error: signal<DisplayError | null>(null),
    starting: signal<string | null>(null),
    stopping: signal(false),
    opened: signal<TestRun | null>(null),
    openedId: signal<string | null>(null),
  };
  /** The kept runs, newest first, each with the short form of its results. */
  readonly runs = this.state.runs.asReadonly();
  /** Whether the runs were read, or failed to be (`error`). */
  readonly loaded = this.state.loaded.asReadonly();
  readonly error = this.state.error.asReadonly();
  /** Which case a run is being started of ("" for all), or null. */
  readonly starting = this.state.starting.asReadonly();
  readonly stopping = this.state.stopping.asReadonly();
  /** The run shown in full; null while it loads and when none is opened. */
  readonly opened = this.state.opened.asReadonly();
  readonly openedId = this.state.openedId.asReadonly();

  /** The run in progress, if any: a target runs one at a time. */
  readonly running = computed(
    () => this.runs().find(({ status }) => status === "running") ?? null,
  );
  /** Whether nothing can be started now. */
  readonly busy = computed(() => !!this.running() || this.starting() !== null);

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

  private readonly target = computed(() => {
    const draft = this.options.draft();
    return draft ? draftTarget(draft._id) : CANVAS_TARGET;
  });
  /** What identifies the runs held: another one holds its own. */
  private readonly scope = computed(() =>
    this.options.known() ? `${this.options.project()} ${this.target()}` : null,
  );

  /**
   * Counts what makes an answer on its way stale: `lists` each time the runs
   * are replaced or start over, `reads` each time a run is read or replaced
   * in full. An answer asked for under an older count is dropped.
   */
  private lists = 0;
  private reads = 0;

  constructor(private readonly options: TargetTestRunsOptions) {
    effect(() => {
      const scope = this.scope();
      untracked(() => this.startOver(scope !== null));
    });

    interval(TEST_RUN_POLL_INTERVAL)
      .pipe(
        filter(() => !!this.running()),
        switchMap(() => {
          const asked = this.lists;
          return this.fetch().pipe(
            filter(() => asked === this.lists),
            catchError(() => EMPTY),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((runs) => this.show(runs));
  }

  /**
   * Whether the run was made against an earlier save of the Draft: it no
   * longer speaks for the Draft.
   */
  outdated(run: TestRun): boolean {
    return this.sinceDraft(run) < 0;
  }

  /** Starts a run of every Test Case, or of the one named, and opens it. */
  start(testCase?: string) {
    const scope = this.scope();
    if (this.busy() || scope === null) {
      return;
    }
    this.state.starting.set(testCase ?? "");
    const url = this.url;
    const draft = this.options.draft();
    const run = defer(() =>
      this.http.post(url, {
        ...(testCase ? { case: testCase } : {}),
        ...(draft ? { draft: draft._id } : {}),
      }),
    );
    // the backend runs the saved Project; a Draft is frozen and needs no save
    (draft ? run : this.projectManager.saveFirst(run))
      .pipe(
        finalize(() => this.state.starting.set(null)),
        filter(() => this.scope() === scope),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (plain) => {
          const started = toInstance(plain as object, TestRun);
          // a list asked for before the run existed would drop it
          this.lists++;
          this.reads++;
          this.state.runs.update((runs) => [started, ...runs]);
          this.state.loaded.set(true);
          this.state.openedId.set(started._id);
          this.state.opened.set(started);
        },
        error: (err: DisplayError) => {
          if (this.scope() === scope) {
            this.options.onFailure("Could not start the test run", err);
            // another session may have started one
            this.load();
          }
        },
      });
  }

  /** Stops the run in progress. */
  stop() {
    const run = this.running();
    if (!run || this.stopping()) {
      return;
    }
    this.state.stopping.set(true);
    this.http
      .post(`${this.url}/${run._id}/stop`, {})
      .pipe(
        finalize(() => this.state.stopping.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (plain) => this.replace(toInstance(plain as object, TestRun)),
        error: (err: DisplayError) =>
          this.options.onFailure("Could not stop the test run", err),
      });
  }

  /** Opens a run, read in full, or closes the one opened. */
  toggle({ _id }: TestRun) {
    if (this.openedId() === _id) {
      this.close();
      return;
    }
    this.state.openedId.set(_id);
    this.state.opened.set(null);
    this.read(_id);
  }

  private get url() {
    return `projects/${this.options.project()}/test-runs`;
  }

  private startOver(known: boolean) {
    this.lists++;
    this.state.loaded.set(false);
    this.state.error.set(null);
    this.state.runs.set([]);
    this.close();
    if (known) {
      this.load();
    }
  }

  private fetch(): Observable<TestRun[]> {
    return this.http
      .get(this.url, { limit: RUNS_LIMIT, target: this.target() })
      .pipe(
        map((runs) =>
          (runs as object[]).map((run) => toInstance(run, TestRun)),
        ),
      );
  }

  private load() {
    const asked = ++this.lists;
    this.fetch()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (runs) => {
          if (asked === this.lists) {
            this.state.error.set(null);
            this.show(runs);
          }
        },
        error: (err: DisplayError) => {
          if (asked === this.lists) {
            this.state.error.set(err);
            this.state.loaded.set(true);
          }
        },
      });
  }

  private show(runs: TestRun[]) {
    this.state.runs.set(runs);
    this.state.loaded.set(true);
    // a run on a later save than the Draft held: the Draft was saved again
    if (runs.some((run) => this.sinceDraft(run) > 0)) {
      this.options.onDraftSaved();
    }
    // the opened run follows its state while it runs, and its end
    const opened = this.opened();
    const listed = runs.find(({ _id }) => _id === this.openedId());
    if (listed && (!opened || opened.status === "running")) {
      this.read(listed._id);
    }
  }

  /**
   * How much later than the Draft held the one a run was made on was saved,
   * in milliseconds; 0 for the saved Project.
   */
  private sinceDraft({ draft }: TestRun): number {
    const held = this.options.draft();
    return draft && held
      ? new Date(draft.draftedAt).getTime() - new Date(held.draftedAt).getTime()
      : 0;
  }

  private close() {
    this.reads++;
    this.state.openedId.set(null);
    this.state.opened.set(null);
  }

  private read(_id: string) {
    const asked = ++this.reads;
    this.http
      .get(`${this.url}/${_id}`)
      .pipe(
        // another run was opened, or this one read again, meanwhile
        filter(() => asked === this.reads),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (plain) =>
          this.state.opened.set(toInstance(plain as object, TestRun)),
        error: (err: DisplayError) => {
          if (asked === this.reads) {
            this.close();
            this.options.onFailure("Could not load the test run", err);
          }
        },
      });
  }

  /** Puts a run read in full in place of its listed and opened forms. */
  private replace(run: TestRun) {
    this.lists++;
    this.reads++;
    this.state.runs.update((runs) =>
      runs.map((listed) => (listed._id === run._id ? run : listed)),
    );
    if (this.openedId() === run._id) {
      this.state.opened.set(run);
    }
  }
}
