import mongo from "app/mongo";
import subDays from "date-fns/subDays";
import env from "utils/env";
import { createLogger } from "utils/logger";
import { toInstance, toPlain } from "utils/transform";
import { ENDED_STATUSES } from "models/launch-run";
import {
  KEEP_TEST_RUNS_DEFAULT,
  KEEP_TEST_RUNS_MAX,
  KEEP_TEST_RUNS_MIN,
  LAUNCH_KEEP_DAYS_DEFAULT,
  LAUNCH_KEEP_DAYS_MAX,
  LAUNCH_KEEP_DAYS_MIN,
  LaunchSettings,
  LaunchSettingsUpdate,
  LaunchSettingsView,
} from "models/settings";
import { User } from "models/user";
import { setLaunchKeepDays } from "packages/launches/live-state";
import {
  countTestRunsBeyond,
  pruneTestRunsBeyond,
} from "packages/tests/run-store";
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

function isKeepTestRuns(value: unknown): value is number {
  return (
    Number.isInteger(value) &&
    (value as number) >= KEEP_TEST_RUNS_MIN &&
    (value as number) <= KEEP_TEST_RUNS_MAX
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

/** A stored document as settings, with the default for what is missing. */
function withDefaults(stored: object | null): LaunchSettings {
  const settings = toInstance(
    {
      keepDays: LAUNCH_KEEP_DAYS_DEFAULT,
      keepTestRuns: KEEP_TEST_RUNS_DEFAULT,
      ...(stored ?? {}),
    },
    LaunchSettings
  );
  // stored before the setting existed, or edited by hand outside 1–50
  if (!isKeepTestRuns(settings.keepTestRuns)) {
    settings.keepTestRuns = KEEP_TEST_RUNS_DEFAULT;
  }
  // a value edited by hand outside 1–90 would delete every ended Launch
  if (!isKeepDays(settings.keepDays)) {
    logger.error(
      `Stored launch settings keepDays=${settings.keepDays} is not 1–90: using ${LAUNCH_KEEP_DAYS_DEFAULT}`
    );
    settings.keepDays = LAUNCH_KEEP_DAYS_DEFAULT;
  }
  return settings;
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
  return withDefaults(stored);
}

/** How many Test Runs each target keeps now (ADR 0040). */
export async function keepTestRuns(): Promise<number> {
  return (await loadLaunchSettings()).keepTestRuns;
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
  keepDays: number,
  keepTestRuns: number
): Promise<LaunchSettingsView> {
  const view = new LaunchSettingsView({
    keepDays: settings.keepDays,
    deletable: await countDeletable(keepDays),
    keepTestRuns: settings.keepTestRuns,
    deletableTestRuns: await countTestRunsBeyond(keepTestRuns),
    updatedAt: settings.updatedAt,
    updatedBy: settings.updatedBy
      ? new User({ _id: settings.updatedBy })
      : undefined,
  });
  const [named] = await withUserNames([view]);
  return named;
}

/**
 * The Launches section for the admin page; `deletable` and
 * `deletableTestRuns` count for the values given, else for the stored ones.
 */
export async function describeLaunchSettings(
  keepDays?: number,
  keepTestRuns?: number
): Promise<LaunchSettingsView> {
  const settings = await loadLaunchSettings();
  return launchSettingsView(
    settings,
    keepDays ?? settings.keepDays,
    keepTestRuns ?? settings.keepTestRuns
  );
}

/**
 * Stores the retention and tells every process. Only what is given is
 * written, in one update: a save without "Keep test runs" leaves the stored
 * count, also one another admin stored meanwhile. A count lower than the one
 * this write replaced deletes the Test Runs beyond it at once, for every
 * target; a failure there is logged, as each target's next run prunes again.
 */
export async function updateLaunchSettings(
  userId: string,
  { keepDays, keepTestRuns }: LaunchSettingsUpdate
): Promise<LaunchSettingsView> {
  const updatedAt = new Date();
  const prior = await mongo.settings.findOneAndUpdate(
    { _id: LAUNCH_SETTINGS_ID },
    {
      $set: {
        keepDays,
        ...(keepTestRuns !== undefined && { keepTestRuns }),
        updatedAt,
        updatedBy: userId,
      },
    },
    { upsert: true, returnDocument: "before" }
  );
  const before = withDefaults(prior);
  const next = new LaunchSettings({
    _id: LAUNCH_SETTINGS_ID,
    keepDays,
    keepTestRuns: keepTestRuns ?? before.keepTestRuns,
    updatedAt,
    updatedBy: userId,
  });
  setLaunchKeepDays(keepDays);
  logger.info(
    `Launch settings changed by ${userId}: keepDays ${before.keepDays} → ${keepDays}, keepTestRuns ${before.keepTestRuns} → ${next.keepTestRuns}`
  );
  // before telling the other processes: a failure there must not skip it
  if (next.keepTestRuns < before.keepTestRuns) {
    try {
      const pruned = await pruneTestRunsBeyond(next.keepTestRuns);
      logger.info(`Deleted ${pruned} test runs beyond ${next.keepTestRuns}`);
    } catch (err) {
      logger.error(err, "Can't delete the test runs beyond the new setting");
    }
  }
  await announceSettingsChange(LAUNCH_SETTINGS_ID);
  return launchSettingsView(next, keepDays, next.keepTestRuns);
}
