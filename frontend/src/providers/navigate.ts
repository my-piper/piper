import { DOCUMENT } from "@angular/common";
import { inject, InjectionToken } from "@angular/core";

/** Leaves the app for a full-page URL, such as the single sign-on flow. */
export const NAVIGATE_TO = new InjectionToken<(url: string) => void>(
  "NAVIGATE_TO",
  {
    providedIn: "root",
    factory: () => {
      const document = inject(DOCUMENT);
      return (url: string) => document.location.assign(url);
    },
  },
);

/** Loads the current page again from the server, dropping in-memory state. */
export const RELOAD_PAGE = new InjectionToken<() => void>("RELOAD_PAGE", {
  providedIn: "root",
  factory: () => {
    const document = inject(DOCUMENT);
    return () => document.location.reload();
  },
});
