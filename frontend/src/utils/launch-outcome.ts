import { signal } from "@angular/core";
import {
  catchError,
  interval,
  map,
  Observable,
  of,
  startWith,
  Subject,
  Subscription,
  mergeMap,
} from "rxjs";
import { LAUNCH_ENDED, LaunchStatus } from "src/models/launch";
import { LaunchEvents } from "src/services/launch-events";
import { HttpService } from "src/services/http.service";
import { LaunchState } from "src/utils/launch-state";
import { toInstance } from "src/utils/models";

/** How often the status is read while nothing tells the Launch ended. */
export const OUTCOME_POLL_INTERVAL = 5_000;

/** The status of one Launch; null when the user may not see it. */
export interface LaunchStatuses {
  status(launch: string): Observable<LaunchStatus | null>;
}

/** `GET /api/launches/status?ids=<launch>`. */
export function httpLaunchStatuses(http: HttpService): LaunchStatuses {
  return {
    status: (launch) =>
      http.get("launches/status", { ids: launch }).pipe(
        map((arr) => (arr as object[])[0] ?? null),
        map((json) => (json ? toInstance(json, LaunchStatus) : null)),
      ),
  };
}

/**
 * How the shown Launch ended, from its status (backend
 * `resolveLaunchStatuses`): the run recorded in the live state, the status
 * stored on the Launch, or `interrupted` the moment it was interrupted, so it
 * knows sooner than the recorded run (`RunClock`) and also for a Launch that
 * never ran a node.
 *
 * - The status is read when a Launch is followed and each time its events may
 *   have been missed (`LaunchEvents.resyncs`: its room joined, the page shown
 *   again, the Launch ended).
 * - While the canvas sees nothing running (`sync`) and the Launch has not
 *   ended, it is read every OUTCOME_POLL_INTERVAL too: the user who watches
 *   may not be the one told the Launch ended.
 * - Once it ended, nothing is read again.
 */
export class LaunchOutcome {
  private readonly current = signal<LaunchStatus | null>(null);
  /** The Launch's status once it ended; null until then. */
  readonly ended = this.current.asReadonly();
  private readonly endings = new Subject<LaunchStatus>();
  /** Each time the status shows the Launch ended. */
  readonly changes = this.endings.asObservable();

  private launch: string | null = null;
  private reads: Subscription | null = null;
  private poll: Subscription | null = null;

  constructor(
    private readonly statuses: LaunchStatuses,
    private readonly events: LaunchEvents,
  ) {}

  /** Follows `launch`, or nothing for null; the same one keeps its status. */
  follow(launch: string | null) {
    if (launch === this.launch) {
      return;
    }
    this.stop();
    this.launch = launch;
    this.current.set(null);
    if (launch) {
      this.reads = this.events
        .resyncs(launch)
        .pipe(
          startWith(undefined),
          mergeMap(() => this.read(launch)),
        )
        .subscribe((status) => this.apply(status));
    }
  }

  /** Polls while the canvas sees nothing running and the Launch runs on. */
  sync(state: LaunchState | null) {
    const quiet = state !== "running";
    if (quiet && !this.poll && this.launch && !this.current()) {
      const launch = this.launch;
      this.poll = interval(OUTCOME_POLL_INTERVAL)
        .pipe(mergeMap(() => this.read(launch)))
        .subscribe((status) => this.apply(status));
    } else if (!quiet) {
      this.stopPoll();
    }
  }

  /** Stops reading; the status stays. */
  stop() {
    this.reads?.unsubscribe();
    this.reads = null;
    this.stopPoll();
  }

  private read(launch: string): Observable<LaunchStatus | null> {
    // a failed read leaves the status as it was: the next one asks again
    return this.statuses.status(launch).pipe(catchError(() => of(null)));
  }

  private apply(status: LaunchStatus | null) {
    if (!status || this.current() || !LAUNCH_ENDED.includes(status.status)) {
      return;
    }
    this.current.set(status);
    this.stop();
    this.endings.next(status);
  }

  private stopPoll() {
    this.poll?.unsubscribe();
    this.poll = null;
  }
}
