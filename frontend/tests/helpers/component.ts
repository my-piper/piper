import { getDebugNode, reflectComponentType } from "@angular/core";
import { ComponentFixture } from "@angular/core/testing";
import { Observable } from "rxjs";

/**
 * The component instance rendered on a host element, for locating elements
 * by an input value. Angular no longer reflects inputs into DOM attributes,
 * and the app's DOM should not grow attributes only for tests.
 */
export function componentOf<T>(element: Element | null): T | undefined {
  return element
    ? (getDebugNode(element)?.componentInstance as T | undefined)
    : undefined;
}

/**
 * Sets a routed component's inputs from route params and resolved data, as
 * the router's input binding does (src/app/app.config.ts): only the inputs
 * named like a key, so a spec passes the route's whole data.
 */
export function setRouteInputs<T>(
  fixture: ComponentFixture<T>,
  data: Record<string, unknown>,
) {
  const mirror = reflectComponentType(fixture.componentRef.componentType);
  for (const { templateName } of mirror?.inputs ?? []) {
    if (templateName in data) {
      fixture.componentRef.setInput(templateName, data[templateName]);
    }
  }
}

/**
 * Keeps a routed component's inputs on a stream of route data, as the router
 * does while the route stays active: a spec changes the route by emitting.
 */
export function bindRouteData<T>(
  fixture: ComponentFixture<T>,
  data: Observable<Record<string, unknown>>,
) {
  // like `unmatchedInputBehavior: "undefinedIfStale"`: a key seen before
  // and gone from the data sets its input to undefined
  const seen = new Set<string>();
  const subscription = data.subscribe((d) => {
    Object.keys(d).forEach((key) => seen.add(key));
    const gone = [...seen].filter((key) => !(key in d));
    setRouteInputs(fixture, {
      ...Object.fromEntries(
        gone.map((key): [string, unknown] => [key, undefined]),
      ),
      ...d,
    });
  });
  fixture.componentRef.onDestroy(() => subscription.unsubscribe());
}
