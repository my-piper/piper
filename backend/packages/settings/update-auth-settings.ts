import mongo from "app/mongo";
import { createLogger } from "core-kit/packages/logger";
import { toPlain } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import { AuthSettings, AuthSettingsUpdate, SsoSettings } from "models/settings";
import { IdentityProvider } from "models/user";
import { discoverOidc } from "packages/oauth/oidc/discovery";
import {
  decryptSecret,
  encryptSecret,
} from "packages/environment/crypt-environment";
import {
  announceSettingsChange,
  AUTH_SETTINGS_ID,
  invalidateAuthSettings,
  loadAuthSettings,
} from "./auth-settings";

const logger = createLogger("settings");

const DEFAULT_LABEL = "SSO";

export type AuthSettingsErrorCode =
  | "no_sign_in_method"
  | "admin_without_sso"
  | "sso_incomplete"
  | "sso_discovery_failed";

function refuse(code: AuthSettingsErrorCode, message: string): DataError {
  return new DataError(message, { code });
}

/** Whether the user can sign in through the given issuer. */
async function hasOidcIdentity(
  userId: string,
  issuer: string
): Promise<boolean> {
  const provider = IdentityProvider.oidc;
  const count = await mongo.users.countDocuments(
    { _id: userId, identities: { $elemMatch: { provider, issuer } } },
    { limit: 1 }
  );
  return count > 0;
}

function changedFields(current: AuthSettings, next: AuthSettings): string[] {
  const changed: string[] = [];
  for (const key of ["password", "signup", "ssoCreateAccounts"] as const) {
    if (current[key] !== next[key]) {
      changed.push(`${key}=${next[key]}`);
    }
  }
  for (const key of ["enabled", "issuer", "clientId", "label"] as const) {
    if (current.sso[key] !== next.sso[key]) {
      changed.push(`sso.${key}=${next.sso[key]}`);
    }
  }
  if (current.sso.clientSecret !== next.sso.clientSecret) {
    // never the value
    changed.push("sso.clientSecret replaced");
  }
  return changed;
}

async function save(current: AuthSettings, next: AuthSettings) {
  await mongo.settings.replaceOne({ _id: AUTH_SETTINGS_ID }, toPlain(next), {
    upsert: true,
  });
  invalidateAuthSettings();
  await announceSettingsChange(AUTH_SETTINGS_ID);
  logger.info(
    `Auth settings changed by ${next.updatedBy}: ${changedFields(current, next).join(", ") || "nothing"}`
  );
}

/**
 * Replaces the Authentication section. Refuses a change that leaves no way
 * to sign in, that locks the acting admin out, or that points SSO at a
 * provider whose discovery fails.
 */
export async function updateAuthSettings(
  adminId: string,
  update: AuthSettingsUpdate
): Promise<AuthSettings> {
  const current = await loadAuthSettings();
  const { sso } = update;
  const next = new AuthSettings({
    _id: AUTH_SETTINGS_ID,
    password: update.password,
    signup: update.signup,
    ssoCreateAccounts: update.ssoCreateAccounts,
    sso: new SsoSettings({
      enabled: sso.enabled,
      issuer: sso.issuer.trim(),
      clientId: sso.clientId.trim(),
      clientSecret: sso.clientSecret
        ? encryptSecret(sso.clientSecret)
        : current.sso.clientSecret,
      label: sso.label.trim() || DEFAULT_LABEL,
    }),
    updatedAt: new Date(),
    updatedBy: adminId,
  });

  if (!next.password && !next.sso.enabled) {
    throw refuse(
      "no_sign_in_method",
      "Keep password sign-in or single sign-on turned on"
    );
  }
  if (
    next.sso.enabled &&
    (!next.sso.issuer || !next.sso.clientId || !next.sso.clientSecret)
  ) {
    throw refuse(
      "sso_incomplete",
      "Single sign-on needs an issuer, a client ID and a client secret"
    );
  }
  if (!next.password && !(await hasOidcIdentity(adminId, next.sso.issuer))) {
    throw refuse(
      "admin_without_sso",
      "Connect single sign-on to your account before turning password sign-in off"
    );
  }

  const clientChanged =
    next.sso.issuer !== current.sso.issuer ||
    next.sso.clientId !== current.sso.clientId ||
    next.sso.clientSecret !== current.sso.clientSecret;
  const turnedOn = next.sso.enabled && !current.sso.enabled;
  if (turnedOn || (clientChanged && next.sso.issuer)) {
    try {
      await discoverOidc({
        issuer: next.sso.issuer,
        clientId: next.sso.clientId,
        clientSecret: next.sso.clientSecret
          ? decryptSecret(next.sso.clientSecret)
          : "",
      });
    } catch (err) {
      throw refuse(
        "sso_discovery_failed",
        `OIDC discovery failed: ${(err as Error).message}`
      );
    }
  }

  await save(current, next);
  return next;
}

/**
 * Break-glass for the CLI: turns password sign-in on or off without the
 * admin checks. It still keeps one way to sign in.
 */
export async function setPasswordAuth(
  password: boolean,
  updatedBy: string
): Promise<AuthSettings> {
  const current = await loadAuthSettings();
  const next = new AuthSettings({
    ...current,
    _id: AUTH_SETTINGS_ID,
    password,
    updatedAt: new Date(),
    updatedBy,
  });
  if (!next.password && !next.sso.enabled) {
    throw refuse(
      "no_sign_in_method",
      "Keep password sign-in or single sign-on turned on"
    );
  }
  await save(current, next);
  return next;
}
