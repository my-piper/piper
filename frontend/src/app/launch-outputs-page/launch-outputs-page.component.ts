import { Component, inject, input } from "@angular/core";
import { toObservable, toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { catchError, map, Observable, of, startWith, switchMap } from "rxjs";
import { ShownOutput } from "src/app/launch-outputs/launch-outputs.component";
import { Launch, LAUNCH_ENDED } from "src/models/launch";
import { HttpService } from "src/services/http.service";
import { httpLaunchStatuses } from "src/utils/launch-outcome";
import { LaunchOutputsComponent } from "../launch-outputs/launch-outputs.component";

const NONE: ReadonlySet<string> = new Set();

@Component({
  selector: "app-launch-outputs-page",
  templateUrl: "./launch-outputs-page.component.html",
  styleUrls: ["./launch-outputs-page.component.scss"],
  imports: [LaunchOutputsComponent],
})
export class LaunchOutputsPageComponent {
  private readonly route = inject(ActivatedRoute);

  private readonly http = inject(HttpService);
  private readonly statuses = httpLaunchStatuses(this.http);

  readonly launch = input.required<Launch>();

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
