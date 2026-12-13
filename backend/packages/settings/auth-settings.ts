import mongo from "app/mongo";
import { SETTINGS_CHANGED_CHANNEL } from "consts/redis";
import env from "utils/env";
import { createLogger } from "utils/logger";
import redis from "app/redis";
import { AuthSettings } from "models/settings";
import { AUTH_SETTINGS_ID, withDefaults } from "./defaults";
import { seedAuthSettings } from "./seed-auth-settings";

export {
  AUTH_SETTINGS_ID,
  defaultAuthSettings,
  withDefaults,
} from "./defaults";

const logger = createLogger("settings");

/** A safety net for a lost `settings:changed` message. */
export const AUTH_SETTINGS_CACHE_LIFETIME = 30 * 1000;

/**
 * The stored settings. The first load of an installation without them
 * writes them from the variables that configured auth before (ADR 0014).
 */
export async function loadAuthSettings(): Promise<AuthSettings> {
  const stored = await mongo.settings.findOne({ _id: AUTH_SETTINGS_ID });
  if (stored) {
    return withDefaults(stored);
  }
  const seeded = await seedAuthSettings(env);
  if (seeded === "nothing to seed") {
    return withDefaults(null);
  }
  if (seeded === "seeded") {
    // processes that read the defaults meanwhile reload
    await announceSettingsChange(AUTH_SETTINGS_ID);
  }
  // another process may have seeded first: read what is stored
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

const listeners = new Map<string, () => void>();

/**
 * Runs `listener` when another section than auth (which this module drops
 * itself) is announced as changed.
 */
export function onSettingsChanged(section: string, listener: () => void) {
  listeners.set(section, listener);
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
      listeners.get(section)?.();
    });
  })();
  return watching;
}
