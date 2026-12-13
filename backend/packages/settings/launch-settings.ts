import mongo from "app/mongo";
import subDays from "date-fns/subDays";
import env from "utils/env";
import { createLogger } from "utils/logger";
import { toInstance, toPlain } from "utils/transform";
import { ENDED_STATUSES } from "models/launch-run";
import {
  LAUNCH_KEEP_DAYS_DEFAULT,
  LAUNCH_KEEP_DAYS_MAX,
  LAUNCH_KEEP_DAYS_MIN,
  LaunchSettings,
  LaunchSettingsUpdate,
  LaunchSettingsView,
} from "models/settings";
import { User } from "models/user";
import { setLaunchKeepDays } from "packages/launches/live-state";
import { withUserNames } from "packages/users/user-names";
import {
  announceSettingsChange,
  onSettingsChanged,
  watchSettingsChanges,
} from "./auth-settings";

const logger = createLogger("settings");

export const LAUNCH_SETTINGS_ID = "launches";

/** A safety net for a lost `settings:changed` message. */
export const LAUNCH_SETTINGS_RELOAD = 30 * 1000;

const DUPLICATE_KEY = 11000;

function isKeepDays(value: unknown): value is number {
  return (
    Number.isInteger(value) &&
    (value as number) >= LAUNCH_KEEP_DAYS_MIN &&
    (value as number) <= LAUNCH_KEEP_DAYS_MAX
  );
}

/** The days `MAX_STORE_LAUNCH_DAYS` set before ADR 0024, when it is valid. */
function legacyKeepDays(): number | null {
  const value = Number(env["MAX_STORE_LAUNCH_DAYS"]);
  return isKeepDays(value) ? value : null;
}

/**
 * Stores the settings from `MAX_STORE_LAUNCH_DAYS` while none are stored
 * (ADR 0024); another process that stored them first wins.
 */
async function seedLaunchSettings(keepDays: number): Promise<void> {
  const seed = new LaunchSettings({
    _id: LAUNCH_SETTINGS_ID,
    keepDays,
    updatedAt: new Date(),
    updatedBy: "env",
  });
  try {
    await mongo.settings.insertOne(toPlain(seed) as { _id: string });
    logger.info(`Seeded launch settings: keepDays=${keepDays}`);
    await announceSettingsChange(LAUNCH_SETTINGS_ID);
  } catch (err) {
    if ((err as { code?: number })?.code !== DUPLICATE_KEY) {
      throw err;
    }
  }
}

/** The stored settings, with the default for what is missing. */
export async function loadLaunchSettings(): Promise<LaunchSettings> {
  let stored = await mongo.settings.findOne({ _id: LAUNCH_SETTINGS_ID });
  if (!stored) {
    const legacy = legacyKeepDays();
    if (legacy !== null) {
      await seedLaunchSettings(legacy);
      stored = await mongo.settings.findOne({ _id: LAUNCH_SETTINGS_ID });
    }
  }
  const settings = toInstance(
    { keepDays: LAUNCH_KEEP_DAYS_DEFAULT, ...(stored ?? {}) },
    LaunchSettings
  );
  // a value edited by hand outside 1–90 would delete every ended Launch
  if (!isKeepDays(settings.keepDays)) {
    logger.error(
      `Stored launch settings keepDays=${settings.keepDays} is not 1–90: using ${LAUNCH_KEEP_DAYS_DEFAULT}`
    );
    settings.keepDays = LAUNCH_KEEP_DAYS_DEFAULT;
  }
  return settings;
}

/** Reads the settings again and applies them to this process's live state. */
async function applyLaunchSettings(): Promise<void> {
  try {
    const { keepDays } = await loadLaunchSettings();
    setLaunchKeepDays(keepDays);
  } catch (err) {
    // the value applied before stays
    logger.error(err);
  }
}

let following: Promise<void> | null = null;

/**
 * Keeps this process's Launch live state on the stored retention: applies it
 * now, again on each `settings:changed` for it and at least every 30 s.
 * Entrypoints that write the live state call it once at start.
 */
export function followLaunchSettings(): Promise<void> {
  following ??= (async () => {
    onSettingsChanged(LAUNCH_SETTINGS_ID, () => void applyLaunchSettings());
    await watchSettingsChanges();
    await applyLaunchSettings();
    setInterval(
      () => void applyLaunchSettings(),
      LAUNCH_SETTINGS_RELOAD
    ).unref();
  })();
  return following;
}

/** How many ended Launches a cleanup keeping `keepDays` would delete now. */
async function countDeletable(keepDays: number): Promise<number> {
  return mongo.launches.countDocuments({
    status: { $in: ENDED_STATUSES },
    launchedAt: { $lt: subDays(new Date(), keepDays) },
  });
}

async function launchSettingsView(
  settings: LaunchSettings,
  keepDays: number
): Promise<LaunchSettingsView> {
  const view = new LaunchSettingsView({
    keepDays: settings.keepDays,
    deletable: await countDeletable(keepDays),
    updatedAt: settings.updatedAt,
    updatedBy: settings.updatedBy
      ? new User({ _id: settings.updatedBy })
      : undefined,
  });
  const [named] = await withUserNames([view]);
  return named;
}

/**
 * The Launches section for the admin page; `deletable` counts for `keepDays`
 * when given, else for the stored value.
 */
export async function describeLaunchSettings(
  keepDays?: number
): Promise<LaunchSettingsView> {
  const settings = await loadLaunchSettings();
  return launchSettingsView(settings, keepDays ?? settings.keepDays);
}

/** Stores the retention and tells every process. */
export async function updateLaunchSettings(
  userId: string,
  { keepDays }: LaunchSettingsUpdate
): Promise<LaunchSettingsView> {
  const current = await loadLaunchSettings();
  const next = new LaunchSettings({
    _id: LAUNCH_SETTINGS_ID,
    keepDays,
    updatedAt: new Date(),
    updatedBy: userId,
  });
  await mongo.settings.replaceOne(
    { _id: LAUNCH_SETTINGS_ID },
    toPlain(next) as { _id: string },
    { upsert: true }
  );
  setLaunchKeepDays(keepDays);
  await announceSettingsChange(LAUNCH_SETTINGS_ID);
  logger.info(
    `Launch settings changed by ${userId}: keepDays ${current.keepDays} → ${keepDays}`
  );
  return launchSettingsView(next, keepDays);
}
