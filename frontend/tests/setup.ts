// Fast-suite setup file (angular.json `setupFiles`). Before it, `ng test`
// loads the polyfills of the `test` build configuration (reflect-metadata,
// which must be evaluated before any decorated model is imported) and
// @angular/localize/init, and initializes TestBed with
// errorOnUnknownElements/errorOnUnknownProperties and destroy-after-each
// teardown. No zone.js is loaded, so TestBed is zoneless like the app
// (src/main.ts): `NgZone` is a no-op zone and change detection is scheduled
// by signals, inputs, bound events and `markForCheck`. Locate components by
// input value with `componentOf` (helpers/component.ts).
import { installIsolation } from "./helpers/isolation";

// The app's index.html always sets <base href>, from which APP_BASE_HREF is
// derived; the Vitest tester page has none, so provide the root one.
if (!document.querySelector("base")) {
  const base = document.createElement("base");
  base.href = "/";
  document.head.prepend(base);
}

installIsolation();
