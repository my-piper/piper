import {
  EnvironmentProviders,
  provideZonelessChangeDetection,
} from "@angular/core";
import { TestBed } from "@angular/core/testing";

/**
 * Opt-in zoneless change detection for a spec file or suite (#681).
 *
 * The app still bootstraps with zone.js, and so does every spec: `ng test`
 * gives TestBed's environment `provideZoneChangeDetection()` whenever zone.js
 * is loaded, and `setup.ts` adds it again. Areas migrated to OnPush + signals
 * (#677) call `useZonelessChangeDetection()` at the top of their spec file or
 * `describe`. Its `beforeEach` provides `provideZonelessChangeDetection()`,
 * which overrides the zone providers: `NgZone` becomes a no-op zone and
 * change detection is scheduled by signals, inputs, bound events and
 * `markForCheck`, not by zone.js turns. zone.js itself stays loaded, so
 * `fakeAsync`/`tick` still control timers and HTTP.
 *
 * #690 makes zoneless the default, drops zone.js and removes this helper.
 */
export function useZonelessChangeDetection() {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [zonelessProviders()] });
  });
}

let providers: EnvironmentProviders | undefined;

/**
 * `provideZonelessChangeDetection()` warns (NG0914) that zone.js is still
 * loaded, which is expected until #690; build the providers once, silently.
 */
function zonelessProviders() {
  if (!providers) {
    const warn = console.warn;
    console.warn = () => undefined;
    try {
      providers = provideZonelessChangeDetection();
    } finally {
      console.warn = warn;
    }
  }
  return providers;
}
