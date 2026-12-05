import { effect, inject, Injector, Signal, untracked } from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { Observable } from "rxjs";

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
 * Route inputs as a stream, like `ActivatedRoute.data`: each subscriber gets
 * the current value on subscribe, so a subscriber in `ngOnInit` builds
 * before the first render, then each later value once. `toObservable` alone
 * waits for an effect, which runs after a routed component's first render,
 * and can replay an older value. Call it in an injection context.
 */
export function routeStream<T>(source: Signal<T>): Observable<T> {
  const injector = inject(Injector);
  return new Observable<T>((subscriber) => {
    let last = source();
    subscriber.next(last);
    const watcher = effect(
      () => {
        const value = source();
        if (value !== last) {
          last = value;
          untracked(() => subscriber.next(value));
        }
      },
      { injector, manualCleanup: true },
    );
    return () => watcher.destroy();
  });
}

/**
 * Input transform for a resolved or static datum that a route may lack: a
 * matrix param of the same name sets the input too (route input binding,
 * #712), and its text reads as none.
 */
export function routeObject<T extends object>(value: unknown): T | undefined {
  return typeof value === "object" && value !== null ? (value as T) : undefined;
}

/** Input transform for a static route flag: only `true` counts, never text. */
export function routeFlag(value: unknown): boolean {
  return value === true;
}
