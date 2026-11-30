import { Router, UrlTree } from "@angular/router";

/** Query parameter on /login that names the page to open after sign-in. */
export const RETURN_URL_PARAM = "returnUrl";

const AUTH_PAGES = ["/login", "/signup"];

/** Whether the URL opens /login or /signup. */
export function isAuthPage(url: string): boolean {
  return AUTH_PAGES.includes(url.split(/[?#]/)[0]);
}

/**
 * The return URL when it is safe to follow: a path inside this app, never
 * another origin (`//host`, `/\host`, `https://…`) and never an auth page.
 */
export function safeReturnUrl(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || /^\/[/\\]/.test(value)) {
    return null;
  }
  return isAuthPage(value) ? null : value;
}

/** /login, remembering `returnUrl` when it is worth coming back to. */
export function loginUrlTree(router: Router, returnUrl?: string): UrlTree {
  const target = safeReturnUrl(returnUrl);
  return router.createUrlTree(
    ["/login"],
    target && target !== "/"
      ? { queryParams: { [RETURN_URL_PARAM]: target } }
      : {},
  );
}
