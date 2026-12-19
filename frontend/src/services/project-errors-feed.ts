import { DestroyRef, Injectable, inject, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { debounceTime, filter, map } from "rxjs";
import { USER_ROOM } from "src/consts/rooms";
import { LaunchEndedEvent } from "src/models/events";
import { LiveService } from "src/services/live.service";
import { MeManager } from "src/services/me.service";
import { toInstance } from "src/utils/models";

/** How long after a failed Launch ends the errors are read again. */
export const ERRORS_REFETCH_DELAY = 10_000;

/**
 * When a Project's errors are read again (#994): on the Errors view's
 * Refresh, and 10 s after the last of the user's Launches failed. The
 * project page provides one, so its Errors tab badge and the Errors view
 * reload together.
 */
@Injectable()
export class ProjectErrorsFeed {
  private readonly current = signal(0);
  /** Changes each time the errors have to be read again. */
  readonly version = this.current.asReadonly();

  constructor() {
    const live = inject(LiveService);
    const me = inject(MeManager);
    const user = me.current();
    if (user) {
      inject(DestroyRef).onDestroy(live.subscribe(USER_ROOM(user._id)));
    }
    // a failed Launch may join a group: read them again 10 s after the last
    live
      .onEvent<object>("launch_ended")
      .pipe(
        map((json) => toInstance(json, LaunchEndedEvent)),
        filter(({ status }) => status === "error"),
        debounceTime(ERRORS_REFETCH_DELAY),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.refresh());
  }

  refresh() {
    this.current.update((n) => n + 1);
  }
}
