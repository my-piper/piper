import { Signal } from "@angular/core";
import { toObservable } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { defer, filter, Observable, startWith } from "rxjs";

export function getRoutes(route: ActivatedRoute): ActivatedRoute[] {
  const result: ActivatedRoute[] = [route];

  for (const child of route.children) {
    result.push(...getRoutes(child));
  }

  return result;
}

export function getMergedData(route: ActivatedRoute): Record<string, any> {
  return getRoutes(route).reduce((acc, r) => {
    const data = r.snapshot?.data || {};
    return { ...acc, ...data };
  }, {});
}

/**
 * Route inputs as a stream, like `ActivatedRoute.data`: it emits the current
 * value on subscribe, so a subscriber in `ngOnInit` builds before the first
 * render, then each change. `toObservable` alone waits for an effect, which
 * runs after a routed component's first render.
 */
export function routeStream<T>(source: Signal<T>): Observable<T> {
  const changes = toObservable(source);
  return defer(() => {
    const first = source();
    return changes.pipe(
      filter((value, index) => index > 0 || value !== first),
      startWith(first),
    );
  });
}
