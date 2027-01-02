import { signal } from "@angular/core";
import {
  catchError,
  defer,
  EMPTY,
  expand,
  first,
  map,
  Observable,
  of,
  Subscription,
  switchMap,
  throwError,
  timer,
} from "rxjs";
import { Launch } from "src/models/launch";
import { LaunchRequest } from "src/models/launch-request";
import { LaunchRun } from "src/models/launch-run";
import { HttpService } from "src/services/http.service";
import type { SaveStatus } from "src/services/project.manager";
import { formatElapsed } from "src/utils/elapsed";
import { LaunchState } from "src/utils/launch-state";
import { toInstance, toPlain } from "src/utils/models";

/**
 * The save of the edited Project (`ProjectManager` fits it). `statusChanges` gives
 * its current value on subscribe; `kick()` saves now instead of after the
 * autosave debounce and sets the status at once (`saved`, `saving`, or the
 * `saving`/`dirty` of a save in flight), so the next value read belongs to
 * this save, never to an earlier failed one.
 */
export interface ProjectSaves {
  readonly statusChanges: Observable<SaveStatus | null>;
  kick(): void;
}

/** Starts Launches of a stored Project and gives back each new Launch. */
export interface ProjectLaunches {
  launch(project: string, request: LaunchRequest): Observable<Launch>;
}

/** Recorded runs of finished Launches; null while none is recorded. */
export interface LaunchRuns {
  run(launch: string): Observable<LaunchRun | null>;
}

/**
 * `POST /api/projects/:id/launch`: the backend merges the body into the
 * Project's stored launch request (backend/api/projects/launch-project.ts).
 */
export function httpProjectLaunches(http: HttpService): ProjectLaunches {
  return {
    launch: (project, request) =>
      http
        .post(`projects/${project}/launch`, toPlain(request))
        .pipe(map((json) => toInstance(json as object, Launch))),
  };
}

/** `GET /api/launches/:id/run`: a launch_runs row or null. */
export function httpLaunchRuns(http: HttpService): LaunchRuns {
  return {
    run: (launch) =>
      http
        .get(`launches/${launch}/run`)
        .pipe(
          map((json) => (json ? toInstance(json as object, LaunchRun) : null)),
        ),
  };
}

/** The save before a Launch failed; the Project shows why. */
export class ProjectNotSavedError extends Error {
  constructor() {
    super("The project could not be saved, so it was not launched");
    this.name = "ProjectNotSavedError";
  }
}

/** A Launch of the Pipeline from all its Start Nodes. */
export function pipelineRequest(): LaunchRequest {
  return toInstance({ options: { bucket: "outputs" } }, LaunchRequest);
}

/** A Launch of one Node only: `inclusive` starts it, whatever its inputs. */
export function nodeRequest(node: string): LaunchRequest {
  return toInstance(
    { options: { bucket: "outputs" }, inclusive: { nodes: [node] } },
    LaunchRequest,
  );
}

/**
 * Starts Launches of a Project. With `saves`, the Project is saved first, so
 * the Launch runs what the canvas shows: a pending edit is saved at once,
 * and a failed save ends the Launch with `ProjectNotSavedError` instead of
 * posting it. Without, the stored Project is launched as it is (the
 * Playground edits no Project).
 *
 * Each call is cold: nothing is saved or posted until it is subscribed.
 */
export class LaunchStarter {
  constructor(
    private readonly launches: ProjectLaunches,
    private readonly saves: ProjectSaves | null = null,
  ) {}

  /** Launches the Pipeline from all its Start Nodes. */
  pipeline(project: string): Observable<Launch> {
    return this.start(project, pipelineRequest());
  }

  /** Launches one Node alone. */
  node(project: string, node: string): Observable<Launch> {
    return this.start(project, nodeRequest(node));
  }

  /** Launches `request`, after the save when there is one. */
  start(project: string, request: LaunchRequest): Observable<Launch> {
    return this.saved().pipe(
      switchMap(() => this.launches.launch(project, request)),
    );
  }

  private saved(): Observable<void> {
    const { saves } = this;
    if (!saves) {
      return of(undefined);
    }
    return defer(() => {
      saves.kick();
      return saves.statusChanges.pipe(
        first(
          (status) =>
            status === null || status === "saved" || status === "error",
        ),
        switchMap((status) =>
          status === "error"
            ? throwError(() => new ProjectNotSavedError())
            : of(undefined),
        ),
      );
    });
  }
}

/** How often the clock ticks while the Launch runs. */
const TICK = 1000;

/**
 * How long to wait before each further read of a run that isn't recorded yet:
 * it reaches the stats a while after its Launch ended. A Launch without one,
 * as of a Test Run, is given up after the last.
 */
export const RUN_RETRY_DELAYS = [2_000, 4_000, 8_000, 16_000, 30_000];

/**
 * The time a shown Launch has run, for the top bar, and its recorded run,
 * for the info card.
 *
 * - While the Launch runs (`sync("running")`) the clock counts from its start
 *   and ticks every second.
 * - When it stops running the clock freezes on its last value and keeps it.
 * - A Launch that is already done or failed when it opens never ran on this
 *   clock: its recorded total is shown instead, once there is one.
 *
 * The recorded run is read when the Launch is first seen done or failed, and
 * for one that ran on this clock again until it is there (`RUN_RETRY_DELAYS`).
 * Both are signals, so a view shows each tick by itself.
 */
export class RunClock {
  private readonly elapsedTime = signal<string | null>(null);
  /** `m:ss` since the Launch started, or its recorded total; null for none. */
  readonly elapsed = this.elapsedTime.asReadonly();
  private readonly run = signal<LaunchRun | null>(null);
  /** The Launch's recorded run, once it finished. */
  readonly recordedRun = this.run.asReadonly();

  private launch: Launch | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** The clock ran for this Launch, so its frozen value stays. */
  private clocked = false;
  private runRequested = false;
  private runRead: Subscription | null = null;

  constructor(private readonly runs: LaunchRuns) {}

  /**
   * Shows `launch`, or nothing for null. Another Launch starts from a blank
   * clock; the same Launch keeps its clock.
   */
  follow(launch: Launch | null) {
    if (launch?._id === this.launch?._id) {
      this.launch = launch;
      return;
    }
    this.stop();
    this.launch = launch;
    this.elapsedTime.set(null);
    this.run.set(null);
    this.clocked = false;
    this.runRequested = false;
  }

  /** Follows the Launch's state as it changes. */
  sync(state: LaunchState | null) {
    const running = state === "running";
    if (running && !this.timer) {
      this.clocked = true;
      this.forgetRead();
      this.tick();
      this.timer = setInterval(() => this.tick(), TICK);
      return;
    }
    if (!running && this.timer) {
      this.stopTimer();
      this.tick();
    }
    if (state === "done" || state === "failed" || state === "stopped") {
      this.readRun();
    }
  }

  /** Stops ticking and reading; the shown values stay. */
  stop() {
    this.stopTimer();
    this.runRead?.unsubscribe();
    this.runRead = null;
  }

  /** It runs on after it looked ended: its end is still to be read. */
  private forgetRead() {
    if (!this.run()) {
      this.runRead?.unsubscribe();
      this.runRead = null;
      this.runRequested = false;
    }
  }

  private stopTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private readRun() {
    const { launch } = this;
    if (!launch || this.runRequested) {
      return;
    }
    this.runRequested = true;
    // Without a recorded run there is no total to show.
    const read = () =>
      this.runs.run(launch._id).pipe(catchError(() => of(null)));
    const delays = this.clocked ? RUN_RETRY_DELAYS : [];
    this.runRead = read()
      .pipe(
        expand((run, attempt) =>
          run || attempt >= delays.length
            ? EMPTY
            : timer(delays[attempt]).pipe(switchMap(read)),
        ),
      )
      .subscribe((run) => {
        this.run.set(run);
        if (Number.isFinite(run?.durationMs) && !this.clocked) {
          this.elapsedTime.set(formatElapsed(run!.durationMs));
        }
      });
  }

  private tick() {
    const from = this.launch?.startedAt ?? this.launch?.launchedAt;
    this.elapsedTime.set(
      from ? formatElapsed(Date.now() - new Date(from).getTime()) : null,
    );
  }
}
