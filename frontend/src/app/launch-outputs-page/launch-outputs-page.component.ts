import { Component, computed, inject, input } from "@angular/core";
import { toObservable, toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { TuiButton } from "@taiga-ui/core";
import {
  catchError,
  map,
  Observable,
  of,
  repeat,
  startWith,
  switchMap,
  takeWhile,
} from "rxjs";
import { ShownOutput } from "src/app/launch-outputs/launch-outputs.component";
import { Launch, LAUNCH_ENDED } from "src/models/launch";
import { UserRole } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { MeManager } from "src/services/me.service";
import { httpLaunchStatuses } from "src/utils/launch-outcome";
import { LaunchOutputsComponent } from "../launch-outputs/launch-outputs.component";

const NONE: ReadonlySet<string> = new Set();

/** How often a running Launch is asked whether it ended, ms. */
const STATUS_POLL = 5_000;

@Component({
  selector: "app-launch-outputs-page",
  templateUrl: "./launch-outputs-page.component.html",
  styleUrls: ["./launch-outputs-page.component.scss"],
  imports: [LaunchOutputsComponent, RouterLink, TuiButton],
})
export class LaunchOutputsPageComponent {
  private readonly route = inject(ActivatedRoute);

  private readonly http = inject(HttpService);
  private readonly statuses = httpLaunchStatuses(this.http);

  readonly launch = input.required<Launch>();

  private readonly me = inject(MeManager).current;
  /**
   * Whether a Test Case could be drafted from the Launch (ADR 0040): it is
   * its Project's own run, not a call of a Deploy, a Child Launch or a test,
   * and the user launched it or is an admin. The Launch pages don't carry
   * the user's access to the Project: whether they may edit it, the backend
   * says when the case is drafted.
   */
  private readonly eligible = computed(() => {
    const launch = this.launch();
    const me = this.me();
    return (
      !!launch.project?._id &&
      !launch.calledVia &&
      !launch.deploy &&
      !launch.parentNode &&
      !!me &&
      (me._id === launch.launchedBy?._id ||
        !!me.roles?.includes(UserRole.admin))
    );
  });

  /** Whether the Launch ended, asked only for one a case can come from. */
  private readonly ended = toSignal(
    toObservable(
      computed(() => (this.eligible() ? this.launch()._id : null)),
    ).pipe(
      switchMap((id) =>
        id
          ? this.statuses.status(id).pipe(
              // asked again until it ended: the page may open on a run
              repeat({ delay: STATUS_POLL }),
              map((status) => !!status && LAUNCH_ENDED.includes(status.status)),
              takeWhile((ended) => !ended, true),
              catchError(() => of(false)),
              startWith(false),
            )
          : of(false),
      ),
    ),
    { initialValue: false },
  );

  /** Whether "Save as test case" is offered: only once the Launch ended. */
  readonly savable = computed(() => this.eligible() && this.ended());

  /**
   * The outputs the Launch ended without: the ones with no value in its state.
   * An output without data alone may still be having its data saved.
   */
  readonly missing = toSignal(
    toObservable(this.launch).pipe(
      switchMap((launch) => {
        const unfilled = [...(launch.outputs?.entries() ?? [])]
          .filter(([, { data }]) => !data)
          .map(([key]) => key);
        return unfilled.length > 0
          ? this.readMissing(launch._id, unfilled).pipe(startWith(NONE))
          : of(NONE);
      }),
    ),
    { initialValue: NONE },
  );

  /** The output in the query (`?id=…&index=…`), shown first. */
  readonly active = toSignal(
    this.route.queryParams.pipe(
      map(({ id, index }): ShownOutput | undefined =>
        id ? { id, index: Number(index) || 0 } : undefined,
      ),
    ),
    { requireSync: true },
  );

  // the state is read once the Launch ended, so no value comes after it; a
  // failed read says nothing of the outputs
  private readMissing(
    id: string,
    unfilled: string[],
  ): Observable<ReadonlySet<string>> {
    return this.statuses.status(id).pipe(
      switchMap((status) =>
        status && LAUNCH_ENDED.includes(status.status)
          ? this.http.get(`launches/${id}/state`).pipe(
              map((state) => (state as { outputs?: object }).outputs ?? {}),
              map(
                (set) =>
                  new Set(unfilled.filter((key) => !Object.hasOwn(set, key))),
              ),
            )
          : of(NONE),
      ),
      catchError(() => of(NONE)),
    );
  }
}
