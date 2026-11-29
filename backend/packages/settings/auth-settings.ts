import mongo from "app/mongo";
import { SETTINGS_CHANGED_CHANNEL } from "consts/redis";
import { createLogger } from "core-kit/packages/logger";
import redis from "core-kit/packages/redis";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { AuthSettings, SsoSettings } from "models/settings";

const logger = createLogger("settings");

export const AUTH_SETTINGS_ID = "auth";

/** A safety net for a lost `settings:changed` message. */
export const AUTH_SETTINGS_CACHE_LIFETIME = 30 * 1000;

export function defaultAuthSettings(): AuthSettings {
  return new AuthSettings({
    _id: AUTH_SETTINGS_ID,
    password: true,
    signup: false,
    sso: new SsoSettings({
      enabled: false,
      issuer: "",
      clientId: "",
      label: "SSO",
    }),
    ssoCreateAccounts: true,
  });
}

/** Fills what the stored document lacks with the defaults. */
export function withDefaults(stored: object | null): AuthSettings {
  const defaults = toPlain(defaultAuthSettings()) as Record<string, object>;
  const plain = (stored ?? {}) as Record<string, object>;
  return toInstance(
    {
      ...defaults,
      ...plain,
      sso: { ...defaults.sso, ...(plain.sso ?? {}) },
    },
    AuthSettings
  );
}

export async function loadAuthSettings(): Promise<AuthSettings> {
  return withDefaults(await mongo.settings.findOne({ _id: AUTH_SETTINGS_ID }));
}

let cached: { settings: Promise<AuthSettings>; loadedAt: number } | null = null;

/**
 * The settings this process works with. Each process keeps them in memory,
 * drops them on a `settings:changed` message and reloads them at least every
 * 30 s. Treat the result as read-only: it is shared.
 */
export function getAuthSettings(): Promise<AuthSettings> {
  const now = Date.now();
  if (!cached || now - cached.loadedAt >= AUTH_SETTINGS_CACHE_LIFETIME) {
    const settings = loadAuthSettings();
    cached = { settings, loadedAt: now };
    settings.catch(() => {
      if (cached?.settings === settings) {
        cached = null;
      }
    });
  }
  return cached.settings;
}

export function invalidateAuthSettings() {
  cached = null;
}

/** Tells every process to reload the settings. */
export async function announceSettingsChange(section: string) {
  await redis.publish(SETTINGS_CHANGED_CHANNEL, section);
}

let watching: Promise<void> | null = null;

/**
 * Subscribes this process to `settings:changed`. Entrypoints that read the
 * settings call it once at start.
 */
export function watchSettingsChanges(): Promise<void> {
  watching ??= (async () => {
    const subscriber = redis.duplicate();
    subscriber.on("error", (err: Error) => logger.error(err));
    await subscriber.connect();
    await subscriber.subscribe(SETTINGS_CHANGED_CHANNEL, (section) => {
      logger.debug(`Settings changed: ${section}`);
      if (section === AUTH_SETTINGS_ID) {
        invalidateAuthSettings();
      }
    });
  })();
  return watching;
}
