import "utils/env";

const KEY_SEPARATOR = ":";

export const REDIS_SECRET_KEY = process.env["REDIS_SECRET_KEY"] || "xyzXYZ";

export const DEPLOY = (slug: string, prefix: string = null) =>
  ["deploy", ...(prefix ? [prefix] : []), slug].join(KEY_SEPARATOR);

// A Launch's live state keys live in packages/launches/live-state/keys.ts.

// Every key in the main Redis DB contains ":", except a scope's list of
// Launches, which is keyed by the bare scope id (packages/launches/live-state/
// keys.ts). Scope ids cannot contain ":", so the two never clash (#1055).

export const GLOBAL_ENVIRONMENT_KEY = "global:environment";
/**
 * Where the Global Environment was kept before #1055. A bare "environment" was
 * a valid scope id, so it could clash with that scope's list. Read only as a
 * fallback until `env move-global-environment` has run after the deploy;
 * remove together with that command.
 */
export const LEGACY_GLOBAL_ENVIRONMENT_KEY = "environment";

/**
 * A Project's concurrency Scope as its Deploys' Launches read it (ADR 0034):
 * the Scope's JSON, or `none` when it has none. It never
 * expires; the Project in Mongo is the source it is built again from.
 */
export const PROJECT_SCOPE_KEY = (project: string) =>
  ["project", project, "scope"].join(KEY_SEPARATOR);
/**
 * Legacy User Environments, read only by `env migrate-user-environments`;
 * remove together with that command.
 */
export const LEGACY_USER_ENVIRONMENT_PREFIX = "environment:";

/** The code `/api/signup/confirm` emails and `/api/signup` asks for. */
export const CONFIRMATION_CODE_KEY = (email: string) =>
  ["confirmation-code", email].join(KEY_SEPARATOR);
export const CONFIRMATION_CODE_EXPIRE = 300;

export const OIDC_STATE_KEY = (state: string) => `oidc:state:${state}`;
export const OIDC_STATE_EXPIRED = 10 * 60;

/** Single-use ticket that lets the oauth process bind an identity to a user. */
export const OIDC_LINK_KEY = (ticket: string) => `oidc:link:${ticket}`;
export const OIDC_LINK_EXPIRED = 5 * 60;

/** Pub/sub channel; the message names the settings section that changed. */
export const SETTINGS_CHANGED_CHANNEL = "settings:changed";
