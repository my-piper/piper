import {
  catchError,
  exhaustMap,
  filter,
  map,
  merge,
  Observable,
  of,
  take,
} from "rxjs";
import { Launch } from "src/models/launch";
import { HttpService } from "src/services/http.service";
import { LaunchEvents } from "src/services/launch-events";
import { toInstance } from "src/utils/models";

/** Reads a Launch again, for its start. */
export interface LaunchReads {
  read(launch: string): Observable<Launch>;
}

/** `GET /api/launches/:id`, as the Launch page's resolver reads it. */
export function httpLaunchReads(http: HttpService): LaunchReads {
  return {
    read: (launch) =>
      http
        .get(`launches/${launch}`)
        .pipe(map((json) => toInstance(json as object, Launch))),
  };
}

/**
 * When `launch` started (#1036): at once when it has `startedAt`, else from
 * the `launch_started` event of its room. A Launch read while it waited in
 * its scope learns its start there, but the page read it before it joined
 * the room and socket events are delivered at most once, so each resync
 * reads it again until its start is known. Emits the start once.
 */
export function launchStart(
  launch: Launch,
  events: LaunchEvents,
  reads: LaunchReads,
): Observable<Date> {
  if (launch.startedAt) {
    return of(launch.startedAt);
  }
  const reread = events.resyncs(launch._id).pipe(
    exhaustMap(() =>
      reads.read(launch._id).pipe(
        map(({ startedAt }) => startedAt ?? null),
        // the next resync reads it again
        catchError(() => of(null)),
      ),
    ),
  );
  // listening for resyncs before the room is joined sees its join
  return merge(reread, events.started(launch._id)).pipe(
    filter((at): at is Date => !!at),
    take(1),
  );
}
