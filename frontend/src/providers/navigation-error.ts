import { inject } from "@angular/core";
import {
  CanMatchFn,
  NavigationError,
  RedirectCommand,
  ResolveFn,
  Router,
} from "@angular/router";
import { AppError } from "src/models/errors";
import { isAuthPage } from "src/utils/login-redirect";
import { reloadOnChunkLoadError } from "./chunk-reload";

/** The route of LoadFailedComponent; only a failed navigation opens it. */
export const LOAD_FAILED_PATH = "load-failed";

/** The same page without the layout, for when the layout is what crashed. */
export const LAYOUT_FAILED_PATH = "layout-failed";

/** What a failed navigation hands to LoadFailedComponent. */
export class LoadFailure {
  constructor(
    readonly error: unknown,
    /** The page threw while it was created: its data had loaded. */
    readonly crashed = false,
  ) {}
}

function currentLoadFailure(): LoadFailure | null {
  const info = inject(Router).currentNavigation()?.extras.info;
  return info instanceof LoadFailure ? info : null;
}

/** Typed by hand, the route is unknown and goes where unknown URLs go. */
export const loadFailedGuard = (() =>
  !!currentLoadFailure()) satisfies CanMatchFn;

/**
 * The failure for the route's component: on a first load the layout's outlet
 * creates it once the navigation, which holds the failure, is over.
 */
export const loadFailureResolver =
  currentLoadFailure satisfies ResolveFn<LoadFailure | null>;

/**
 * For withNavigationErrorHandler. A stale chunk reloads the page. Otherwise,
 * when nothing is shown yet (the first page, or the one after signing in),
 * the error gets a page instead of a blank one (#1095). The browser keeps the
 * URL, so reloading tries it again. A page that is open already stays, unless
 * the new page threw while the router created it: the open one is gone by then
 * (#1106). When the error page can't open either, the layout around it is what
 * crashes, and the error is shown without it (#1111). Crashes the router does
 * not see are caught by the `@boundary` around the outlets.
 */
export function handleNavigationError(
  failed: NavigationError,
): RedirectCommand | void {
  if (reloadOnChunkLoadError(failed)) {
    return;
  }
  const router = inject(Router);
  const [inLayout, bare] = [LOAD_FAILED_PATH, LAYOUT_FAILED_PATH].map((path) =>
    router.createUrlTree(["/", path]),
  );
  // the router takes the new state right before it swaps the pages
  const crashed =
    !!failed.target && router.routerState.snapshot === failed.target;
  const open = !crashed && router.navigated && !isAuthPage(router.url);
  if (open || failed.url === router.serializeUrl(bare)) {
    return;
  }
  const target = failed.url === router.serializeUrl(inLayout) ? bare : inLayout;
  // HttpService logs its own; the redirect would hide any other
  if (!(failed.error instanceof AppError)) {
    console.error(`Could not open ${failed.url}`, failed.error);
  }
  return new RedirectCommand(target, {
    skipLocationChange: true,
    info: new LoadFailure(failed.error, crashed),
  });
}
