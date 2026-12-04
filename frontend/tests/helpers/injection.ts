import { TestBed } from "@angular/core/testing";

/**
 * Calls a functional guard or resolver the way the router does: in the
 * TestBed injection context, so its `inject()` calls resolve.
 */
export function inInjectionContext<A extends unknown[], R>(
  fn: (...args: A) => R,
): (...args: A) => R {
  return (...args) => TestBed.runInInjectionContext(() => fn(...args));
}
