// Fast-suite setup file (angular.json `setupFiles`). Before it, `ng test`
// loads the polyfills of the `test` build configuration (zone.js, only for
// `fakeAsync`, and reflect-metadata, which must be evaluated before any
// decorated model is imported), zone.js/testing and @angular/localize/init,
// and initializes TestBed with errorOnUnknownElements/errorOnUnknownProperties
// and destroy-after-each teardown.
import {
  EnvironmentProviders,
  provideZonelessChangeDetection,
} from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { installIsolation } from "./helpers/isolation";
import { installProxyZone } from "./helpers/proxy-zone";

// First, so the hooks below and every spec run in a ProxyZone like under
// Jasmine (helpers/proxy-zone.ts).
installProxyZone();

// The app is zoneless (src/main.ts), and so is every spec. `ng test` gives
// TestBed's environment `provideZoneChangeDetection()` whenever zone.js is
// loaded, which it is here for `fakeAsync`; this overrides it, so `NgZone`
// is a no-op zone and change detection is scheduled by signals, inputs, bound
// events and `markForCheck`, as in the app. Locate components by input value
// with `componentOf` (helpers/component.ts).
beforeEach(() => {
  TestBed.configureTestingModule({ providers: [zonelessProviders()] });
});

let zoneless: EnvironmentProviders | undefined;

/**
 * `provideZonelessChangeDetection()` warns (NG0914) that zone.js is loaded,
 * which in the specs is only for `fakeAsync`; build the providers once,
 * silently.
 */
function zonelessProviders() {
  if (!zoneless) {
    const warn = console.warn;
    console.warn = () => undefined;
    try {
      zoneless = provideZonelessChangeDetection();
    } finally {
      console.warn = warn;
    }
  }
  return zoneless;
}

// The app's index.html always sets <base href>, from which APP_BASE_HREF is
// derived; the Vitest tester page has none, so provide the root one.
if (!document.querySelector("base")) {
  const base = document.createElement("base");
  base.href = "/";
  document.head.prepend(base);
}

installIsolation();
