import { Component, DestroyRef, inject, input, signal } from "@angular/core";
import { takeUntilDestroyed, toObservable } from "@angular/core/rxjs-interop";
import { chunk as batchesOf, cloneDeep, merge } from "lodash";
import last from "lodash/last";
import { TuiDialogService, TuiButton, TuiHint, TuiIcon } from "@taiga-ui/core";
import {
  catchError,
  delay,
  filter,
  finalize,
  forkJoin,
  interval,
  map,
  Observable,
  of,
  Subscription,
  switchMap,
} from "rxjs";
import { AppConfig } from "src/models/app-config";
import {
  LaunchEndedEvent,
  SetLaunchErrorsEvent,
  SetLaunchInputsEvent,
  SetLaunchOutputEvent,
} from "src/models/events";
import {
  Launch,
  LAUNCH_ENDED,
  LaunchesFilter,
  LaunchStatus,
  LaunchStatusValue,
} from "src/models/launch";
import { PipelineLaunchedSignal } from "src/models/signals/launch";
import { UserRole } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { LiveService } from "src/services/live.service";
import { MeManager } from "src/services/me.service";
import { SignalsService } from "src/services/signals.service";
import { UI_DELAY } from "src/consts/ui";
import { MAX_STATUS_IDS } from "src/consts/launch";
import { confirmDelete } from "src/utils/confirm-delete";
import { mapTo, toInstance, toPlain } from "src/utils/models";
import { USER_ROOM } from "src/consts/rooms";
import { LaunchOutputsComponent } from "../launch-outputs/launch-outputs.component";
import { RouterLink } from "@angular/router";
import { TuiSkeleton } from "@taiga-ui/kit";
import { WaIntersectionObserver } from "@ng-web-apis/intersection-observer";
import {
  DatePipe,
  KeyValuePipe,
  SlicePipe,
  UpperCasePipe,
} from "@angular/common";
import { TimePassedPipe } from "src/pipes/time-passed.pipe";
import { MockArrayPipe } from "src/pipes/mock-array.pipe";
import { UserNamePipe } from "../../pipes/user-name";
import { ImageProxyPipe } from "src/pipes/image-proxy";
import { interruptCauseText } from "src/utils/interrupt-cause";
import { OrderByPipe } from "src/pipes/order-by";
import { CanPipe } from "src/pipes/can";
import { CompactJsonPipe } from "src/pipes/compact-json";

/** How often the list asks for the status of its launches that run, in ms. */
export const STATUS_POLL_INTERVAL = 30_000;

/**
 * How many launches one page asks for: rows come out full on a grid of 2, 3,
 * 4, 6 or 8 columns (4 rows of 6).
 */
export const LAUNCHES_PAGE_SIZE = 24;

/** How many images of an image[] input the inputs hint shows before "+N". */
export const MAX_HINT_IMAGES = 4;

/** What a card's status pill shows (data-state) for each status. */
const CARD_STATES: Record<LaunchStatusValue, string> = {
  running: "running",
  stalled: "stalled",
  done: "done",
  error: "failed",
  interrupted: "interrupted",
};

/** A launch without a status was just started from the playground. */
function statusOf(launch: Launch): LaunchStatusValue {
  return launch.status ?? "running";
}

function hasEnded(launch: Launch) {
  return LAUNCH_ENDED.includes(statusOf(launch));
}

/**
 * A copy of the launch with the changes: a card's view is OnPush, so a
 * launch that changes is replaced, never changed in place.
 */
function changed(launch: Launch, changes: Partial<Launch>): Launch {
  return Object.assign(
    Object.create(Object.getPrototypeOf(launch)) as Launch,
    launch,
    changes,
  );
}

@Component({
  selector: "app-launches",
  templateUrl: "./launches.component.html",
  styleUrls: ["./launches.component.scss"],
  imports: [
    LaunchOutputsComponent,
    RouterLink,
    TuiButton,
    TuiSkeleton,
    DatePipe,
    KeyValuePipe,
    SlicePipe,
    UpperCasePipe,
    TimePassedPipe,
    MockArrayPipe,
    UserNamePipe,
    ImageProxyPipe,
    OrderByPipe,
    CanPipe,
    CompactJsonPipe,
    TuiHint,
    TuiIcon,
    WaIntersectionObserver,
  ],
  host: {
    "[class.compact]": "compact()",
  },
})
export class LaunchesComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogs = inject(TuiDialogService);
  readonly config = inject(AppConfig);
  private readonly http = inject(HttpService);
  private readonly live = inject(LiveService);
  private readonly me = inject(MeManager);
  private readonly signals = inject(SignalsService);

  userRole = UserRole;
  readonly MAX_HINT_IMAGES = MAX_HINT_IMAGES;

  /** A new filter lists its launches from the start. */
  readonly filter = input.required<LaunchesFilter>();

  /** Narrower cards without who launched them, beside the Playground form. */
  readonly compact = input(false);

  readonly loading = signal(false);
  /** The launches being deleted, by id. */
  readonly removing = signal<Readonly<Record<string, boolean>>>({});
  readonly error = signal<Error | null>(null);

  /** The last page loaded: an empty one ends the list. */
  readonly chunk = signal<Launch[]>([]);
  readonly launches = signal<Launch[]>([]);

  private loadRequest: Subscription | null = null;
  private poll: Subscription | null = null;

  constructor() {
    toObservable(this.filter)
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        this.launches.set([]);
        this.load();
      });

    this.signals.feed.pipe(takeUntilDestroyed()).subscribe((event) => {
      // Other events (the Playground form's request changes) can come before
      // the filter is bound, so it is read only for a launch.
      if (!(event instanceof PipelineLaunchedSignal)) {
        return;
      }
      // a list filtered by status shows what it read: a new launch is running;
      // a list of Child Launches has no place for one a user started
      const { status, parent } = this.filter();
      if (!status && parent !== "child") {
        const { launch } = event;
        this.launches.update((launches) => [launch, ...launches]);
        this.followStatuses();
      }
    });

    this.listen();
    this.destroyRef.onDestroy(() => {
      this.loadRequest?.unsubscribe();
      this.poll?.unsubscribe();
    });
  }

  private listen() {
    this.destroyRef.onDestroy(
      this.live.subscribe(USER_ROOM(this.me.current()._id)),
    );
    this.live
      .onEvent<object>("set_inputs")
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        map((json) => toInstance(json, SetLaunchInputsEvent)),
      )
      .subscribe(({ launch, inputs }) =>
        this.change(launch, () => ({ inputs })),
      );

    this.live
      .onEvent<object>("set_output")
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        map((json) => toInstance(json, SetLaunchOutputEvent)),
      )
      .subscribe(({ launch, id, output }) =>
        this.change(launch, (l) => {
          // Outputs unknown to the listed launch are added, not dropped.
          const outputs = new Map(l.outputs ?? []);
          const o = outputs.get(id);
          outputs.set(id, o ? merge(cloneDeep(o), output) : output);
          return { outputs };
        }),
      );
    this.live
      .onEvent<object>("set_errors")
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        map((json) => toInstance(json, SetLaunchErrorsEvent)),
      )
      .subscribe(({ launch, errors }) =>
        this.change(launch, () => ({ errors })),
      );
    this.live
      .onEvent<object>("launch_ended")
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        map((json) => toInstance(json, LaunchEndedEvent)),
      )
      .subscribe(({ launch, status, interruptCause }) =>
        this.applyStatuses([
          toInstance(
            { _id: launch, status, activeUntil: null, interruptCause },
            LaunchStatus,
          ),
        ]),
      );
  }

  /** Replaces the listed launch with the id by a copy with the changes. */
  private change(id: string, changes: (launch: Launch) => Partial<Launch>) {
    this.launches.update((launches) =>
      launches.map((l) => (l._id === id ? changed(l, changes(l)) : l)),
    );
  }

  /** What the card of the launch shows in its status pill. */
  cardState(launch: Launch): string {
    return CARD_STATES[statusOf(launch)];
  }

  /** Why the launch was interrupted, for the hint of its status pill. */
  interruptCause(launch: Launch): string | null {
    return statusOf(launch) === "interrupted"
      ? interruptCauseText(launch.interruptCause)
      : null;
  }

  /**
   * Whether a Test Case can be drafted from the launch (ADR 0040): it ended
   * and is its Project's own run, not a call of a Deploy, a Child Launch or
   * a test. Whether the user may change the Project's tests shows when the
   * new case opens.
   */
  savable(launch: Launch): boolean {
    return (
      hasEnded(launch) &&
      !!launch.project?._id &&
      !launch.calledVia &&
      !launch.deploy &&
      !launch.parentNode
    );
  }

  /**
   * Whether the launch still runs, not stalled: the server refuses to delete
   * it (409) until it is interrupted.
   */
  isActive(launch: Launch): boolean {
    return statusOf(launch) === "running";
  }

  /** Whether the launch has not ended, so its outputs may still come. */
  isRunning(launch: Launch): boolean {
    return !hasEnded(launch);
  }

  // Asks every STATUS_POLL_INTERVAL for the status of the listed launches
  // that have not ended, MAX_STATUS_IDS at a time; `launch_ended` tells
  // sooner. It stops once every listed launch has ended.
  private followStatuses() {
    if (this.poll || this.launches().every(hasEnded)) {
      return;
    }
    this.poll = interval(STATUS_POLL_INTERVAL)
      .pipe(
        map(() =>
          this.launches()
            .filter((l) => !hasEnded(l))
            .map((l) => l._id),
        ),
        filter((ids) => ids.length > 0),
        switchMap((ids) =>
          forkJoin(
            batchesOf(ids, MAX_STATUS_IDS).map((batch) =>
              this.statusesOf(batch),
            ),
          ),
        ),
        map((batches) => batches.flat()),
      )
      .subscribe((statuses) => this.applyStatuses(statuses));
  }

  /**
   * The status of these launches; a batch that fails gives none, so the
   * other batches still apply and the next poll asks again.
   */
  private statusesOf(ids: string[]): Observable<LaunchStatus[]> {
    return this.http.get("launches/status", { ids: ids.join(",") }).pipe(
      map((arr) => (arr as object[]).map((e) => toInstance(e, LaunchStatus))),
      catchError((err) => {
        this.error.set(err.error);
        return of([]);
      }),
    );
  }

  private applyStatuses(statuses: LaunchStatus[]) {
    for (const { _id, status, activeUntil, interruptCause } of statuses) {
      this.change(_id, () => ({ status, activeUntil, interruptCause }));
    }
    if (this.launches().every(hasEnded)) {
      this.poll?.unsubscribe();
      this.poll = null;
    }
  }

  // not a resource: pages are appended by cursor and statuses are polled
  private load(cursor?: string) {
    this.loading.set(true);

    const filter = mapTo(
      { ...this.filter(), cursor, limit: LAUNCHES_PAGE_SIZE },
      LaunchesFilter,
    );
    this.loadRequest?.unsubscribe();
    this.loadRequest = this.http
      .get("launches", toPlain(filter))
      .pipe(
        finalize(() => this.loading.set(false)),
        map((arr) => (arr as object[]).map((e) => toInstance(e, Launch))),
      )
      .subscribe({
        next: (launches) => {
          this.chunk.set(launches);
          this.launches.update((listed) => [...listed, ...launches]);
          this.followStatuses();
        },
        error: (err) => this.error.set(err.error),
      });
  }

  loadMore() {
    // an item without a cursor has no next page after it: loading again would start over
    const cursor = last(this.launches())?.cursor;
    if (cursor) {
      this.load(cursor);
    }
  }

  remove(launch: Launch) {
    const { _id } = launch;
    confirmDelete(
      this.dialogs,
      "Delete?",
      "Delete this launch and its outputs?",
    )
      .pipe(
        switchMap(() => {
          this.removing.update((removing) => ({ ...removing, [_id]: true }));
          return this.http.delete(`launches/${_id}`).pipe(
            delay(UI_DELAY),
            finalize(() =>
              this.removing.update(({ [_id]: _, ...removing }) => removing),
            ),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        // The list may have changed while the dialog was open.
        next: () =>
          this.launches.update((launches) =>
            launches.filter((l) => l._id !== _id),
          ),
        error: (err) => this.error.set(err.error),
      });
  }
}
