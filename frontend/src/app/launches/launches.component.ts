import {
  ChangeDetectorRef,
  Component,
  Input,
  OnDestroy,
  ChangeDetectionStrategy,
  DestroyRef,
  inject,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { plainToInstance } from "class-transformer";
import { assign, merge } from "lodash";
import last from "lodash/last";
import { TuiDialogService } from "@taiga-ui/core";
import { TUI_CONFIRM, type TuiConfirmData } from "@taiga-ui/kit";
import {
  delay,
  filter,
  finalize,
  interval,
  map,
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
import { mapTo, toPlain } from "src/utils/models";
import { USER_ROOM } from "src/consts/rooms";

/** How often the list asks for the status of its launches that run, in ms. */
export const STATUS_POLL_INTERVAL = 30_000;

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

@Component({
  selector: "app-launches",
  templateUrl: "./launches.component.html",
  styleUrls: ["./launches.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class LaunchesComponent implements OnDestroy {
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogs = inject(TuiDialogService);

  userRole = UserRole;

  private _filter!: LaunchesFilter;

  progress = {
    removing: {} as { [launch: string]: boolean },
    loading: false,
  };
  error: Error;

  @Input()
  set filter(filter: LaunchesFilter) {
    this._filter = filter;
    this.launches = [];
    this.load();
  }

  get filter() {
    return this._filter;
  }

  chunk: Launch[] = [];
  launches: Launch[] = [];

  subscriptions: { user: () => void; poll: Subscription | null } = {
    user: null,
    poll: null,
  };

  constructor(
    public config: AppConfig,
    private http: HttpService,
    private live: LiveService,
    private me: MeManager,
    private signals: SignalsService,
    private cd: ChangeDetectorRef,
  ) {}

  ngOnInit() {
    this.listen();

    this.signals.feed
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (event instanceof PipelineLaunchedSignal) {
          const { launch } = event;
          this.launches.unshift(launch);
          this.followStatuses();
          this.cd.detectChanges();
        }
      });
  }

  private listen() {
    this.subscriptions.user = this.live.subscribe(USER_ROOM(this.me.user._id));
    this.live.socket
      .fromEvent<object>("set_inputs")
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        map((json) => plainToInstance(SetLaunchInputsEvent, json)),
      )
      .subscribe(({ launch, inputs }) => {
        for (const l of this.launches) {
          if (l._id === launch) {
            assign(l, { inputs });
            this.cd.detectChanges();
          }
        }
      });

    this.live.socket
      .fromEvent<object>("set_output")
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        map((json) => plainToInstance(SetLaunchOutputEvent, json)),
      )
      .subscribe(({ launch, id, output }) => {
        for (const l of this.launches) {
          if (l._id === launch) {
            // Outputs unknown to the listed launch are added, not dropped.
            l.outputs ??= new Map();
            const o = l.outputs.get(id);
            l.outputs.set(id, o ? merge(o, output) : output);
            this.cd.detectChanges();
          }
        }
      });
    this.live.socket
      .fromEvent<object>("set_errors")
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        map((json) => plainToInstance(SetLaunchErrorsEvent, json)),
      )
      .subscribe(({ launch, errors }) => {
        for (const l of this.launches) {
          if (l._id === launch) {
            l.errors = errors;
            this.cd.detectChanges();
          }
        }
      });
    this.live.socket
      .fromEvent<object>("launch_ended")
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        map((json) => plainToInstance(LaunchEndedEvent, json)),
      )
      .subscribe(({ launch, status }) =>
        this.applyStatuses([
          plainToInstance(LaunchStatus, {
            _id: launch,
            status,
            activeUntil: null,
          }),
        ]),
      );
  }

  /** What the card of the launch shows in its status pill. */
  cardState(launch: Launch): string {
    return CARD_STATES[statusOf(launch)];
  }

  /** Whether the launch has not ended, so its outputs may still come. */
  isRunning(launch: Launch): boolean {
    return !hasEnded(launch);
  }

  // Asks every STATUS_POLL_INTERVAL for the status of the listed launches
  // that have not ended, in one request; `launch_ended` tells sooner. It
  // stops once every listed launch has ended.
  private followStatuses() {
    if (this.subscriptions.poll || this.launches.every(hasEnded)) {
      return;
    }
    this.subscriptions.poll = interval(STATUS_POLL_INTERVAL)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        map(() => this.launches.filter((l) => !hasEnded(l)).map((l) => l._id)),
        filter((ids) => ids.length > 0),
        switchMap((ids) =>
          this.http.get("launches/status", { ids: ids.join(",") }),
        ),
        map((arr) =>
          (arr as object[]).map((e) => plainToInstance(LaunchStatus, e)),
        ),
      )
      .subscribe({
        next: (statuses) => this.applyStatuses(statuses),
        error: (err) => {
          this.error = err.error;
          this.subscriptions.poll = null;
        },
      });
  }

  private applyStatuses(statuses: LaunchStatus[]) {
    for (const { _id, status, activeUntil } of statuses) {
      for (const l of this.launches) {
        if (l._id === _id) {
          assign(l, { status, activeUntil });
        }
      }
    }
    if (this.launches.every(hasEnded)) {
      this.subscriptions.poll?.unsubscribe();
      this.subscriptions.poll = null;
    }
    this.cd.detectChanges();
  }

  ngOnDestroy(): void {
    this.subscriptions.user?.();
    this.subscriptions.poll?.unsubscribe();
  }

  private load(cursor?: string) {
    this.progress.loading = true;
    this.cd.detectChanges();

    const filter = mapTo({ ...this.filter, cursor }, LaunchesFilter);
    this.http
      .get("launches", toPlain(filter))
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.loading = false;
          this.cd.detectChanges();
        }),
        map((arr) => (arr as object[]).map((e) => plainToInstance(Launch, e))),
      )
      .subscribe({
        next: (launches) => {
          this.chunk = launches;
          this.launches.push(...launches);
          this.followStatuses();
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err.error),
      });
  }

  loadMore() {
    const launch = last(this.launches);
    if (launch) {
      this.load(launch.cursor);
    }
  }

  remove(launch: Launch) {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: $localize`:@@message.confirm_delete:Delete?`,
        size: "s",
        data: {
          content: $localize`:@@message.confirm_delete_launch:Delete this launch and its outputs?`,
          yes: $localize`:@@action.delete:Delete`,
          no: $localize`:@@action.cancel:Cancel`,
          // A named primary action, then a ghost Cancel (docs/design.md, #298).
          appearance: ["primary-destructive", "flat-grayscale"],
        } satisfies TuiConfirmData,
      })
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.progress.removing[launch._id] = true;
          this.cd.detectChanges();
          return this.http.delete(`launches/${launch._id}`).pipe(
            delay(UI_DELAY),
            finalize(() => {
              delete this.progress.removing[launch._id];
              this.cd.detectChanges();
            }),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          // The list may have changed while the dialog was open.
          const index = this.launches.indexOf(launch);
          if (index >= 0) {
            this.launches.splice(index, 1);
          }
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err.error),
      });
  }
}
