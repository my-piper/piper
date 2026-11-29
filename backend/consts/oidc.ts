import { BASE_URL } from "./core";

// The provider and the client are auth settings in the DB (ADR 0014).
export const OIDC_CALLBACK_URL = [BASE_URL, "oauth/oidc/callback"].join("/");
export const OIDC_SCOPE = "openid email profile";

/** Cookies that tie a flow to the browser which started it. */
export const OIDC_STATE_COOKIE = "oidc_state";
export const OIDC_LINK_COOKIE = "oidc_link";
export const OIDC_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: BASE_URL.startsWith("https:"),
  path: "/",
};
