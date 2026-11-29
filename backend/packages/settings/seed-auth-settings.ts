import mongo from "app/mongo";
import { createLogger } from "core-kit/packages/logger";
import { toPlain } from "core-kit/packages/transform";
import { AuthSettings, SsoSettings } from "models/settings";
import { encryptSecret } from "packages/environment/crypt-environment";
import { AUTH_SETTINGS_ID, defaultAuthSettings } from "./defaults";

const logger = createLogger("settings");

const DUPLICATE_KEY = 11000;

/** The variables that configured auth before ADR 0014. */
export type LegacyAuthEnv = {
  OIDC_AUTH?: string;
  OIDC_ISSUER?: string;
  OIDC_CLIENT_ID?: string;
  OIDC_CLIENT_SECRET?: string;
  OIDC_LABEL?: string;
  ALLOW_SIGNUP?: string;
};

const LEGACY_NAMES: (keyof LegacyAuthEnv)[] = [
  "OIDC_AUTH",
  "OIDC_ISSUER",
  "OIDC_CLIENT_ID",
  "OIDC_CLIENT_SECRET",
  "OIDC_LABEL",
  "ALLOW_SIGNUP",
];

export function authSettingsFromEnv(env: LegacyAuthEnv): AuthSettings {
  const defaults = defaultAuthSettings();
  return new AuthSettings({
    ...defaults,
    signup: env.ALLOW_SIGNUP === "yes",
    sso: new SsoSettings({
      enabled: env.OIDC_AUTH === "yes",
      issuer: env.OIDC_ISSUER || "",
      clientId: env.OIDC_CLIENT_ID || "",
      clientSecret: env.OIDC_CLIENT_SECRET
        ? encryptSecret(env.OIDC_CLIENT_SECRET)
        : undefined,
      label: env.OIDC_LABEL || defaults.sso.label,
    }),
    updatedAt: new Date(),
    updatedBy: "env",
  });
}

export type SeedResult = "seeded" | "exists" | "nothing to seed";

/**
 * Writes the settings document from the old variables, once: an existing
 * document is never touched, and of concurrent processes only the first
 * insert wins. Remove together with the variables once every installation
 * has started with ADR 0014.
 */
export async function seedAuthSettings(
  env: LegacyAuthEnv
): Promise<SeedResult> {
  if (!LEGACY_NAMES.some((name) => env[name])) {
    return "nothing to seed";
  }
  const settings = authSettingsFromEnv(env);
  try {
    await mongo.settings.insertOne(
      toPlain(settings) as { _id: typeof AUTH_SETTINGS_ID }
    );
  } catch (err) {
    if ((err as { code?: number })?.code === DUPLICATE_KEY) {
      return "exists";
    }
    throw err;
  }
  logger.info(
    `Auth settings seeded from env: signup=${settings.signup}, sso.enabled=${settings.sso.enabled}`
  );
  return "seeded";
}
