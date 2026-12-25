import { DOCUMENT } from "@angular/common";
import { computed, inject, Injectable, linkedSignal } from "@angular/core";
import { toObservable } from "@angular/core/rxjs-interop";
import { NavigationEnd, Router } from "@angular/router";
import {
  catchError,
  EMPTY,
  filter,
  fromEvent,
  map,
  merge,
  Observable,
  switchMap,
  tap,
} from "rxjs";
import { MenuCounts } from "src/models/menu-counts";
import { MenuCountsChangedSignal } from "src/models/signals/menu-counts";
import { toInstance } from "src/utils/models";
import { HttpService } from "./http.service";
import { MeManager } from "./me.service";
import { SignalsService } from "./signals.service";

/** How often navigation and returning to the tab ask for the counts at most. */
export const COUNTS_MAX_AGE = 30_000;

/**
 * The numbers of the main menu (#1135). They load while the menu watches
 * them; whoever creates or removes a Project or a Deploy Draft emits a
 * `MenuCountsChangedSignal`.
 */
@Injectable({ providedIn: "root" })
export class MenuCountsService {
  private readonly http = inject(HttpService);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly me = inject(MeManager);
  private readonly signals = inject(SignalsService);

  private readonly user = computed(() => this.me.current()?._id ?? null);
  private readonly users = toObservable(this.user);
  private askedAt = 0;

  /** The last known counts of the signed-in user; null until they load. */
  readonly counts = linkedSignal<string | null, MenuCounts | null>({
    source: this.user,
    computation: () => null,
  });

  /** Keeps the counts fresh while subscribed. */
  watch(): Observable<void> {
    // the user's id loads them right away: the navigation that opened the
    // menu must not ask a second time
    this.askedAt = Date.now();
    const navigated = this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
    );
    const visible = fromEvent(this.document, "visibilitychange").pipe(
      filter(() => this.document.visibilityState === "visible"),
    );
    const stale = merge(navigated, visible).pipe(
      filter(() => Date.now() - this.askedAt >= COUNTS_MAX_AGE),
    );
    const changed = this.signals.feed.pipe(
      filter((signal) => signal instanceof MenuCountsChangedSignal),
    );
    return merge(this.users, changed, stale).pipe(
      switchMap(() => (this.user() ? this.load() : EMPTY)),
    );
  }

  private load(): Observable<void> {
    this.askedAt = Date.now();
    return this.http.get("me/counts").pipe(
      map((json) => toInstance(json as object, MenuCounts)),
      tap((counts) => this.counts.set(counts)),
      map((): void => undefined),
      // the menu works without the numbers: keep the last known ones
      catchError(() => EMPTY),
    );
  }
}
