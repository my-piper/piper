import {
  GLOBAL_ENVIRONMENT_KEY,
  LEGACY_GLOBAL_ENVIRONMENT_KEY,
} from "consts/redis";
import redis from "app/redis";
import { toInstance, toPlain } from "utils/transform";
import { Environment } from "models/environment";

/**
 * The legacy Global Environment, or null. The legacy key is a valid scope id,
 * so once the Global Environment has moved it may hold that scope's list of
 * Launches: only a string there is the Global Environment.
 */
export async function readLegacyGlobalEnvironment(): Promise<string | null> {
  if ((await redis.type(LEGACY_GLOBAL_ENVIRONMENT_KEY)) !== "string") {
    return null;
  }
  return redis.get(LEGACY_GLOBAL_ENVIRONMENT_KEY);
}

/**
 * The stored (encrypted) Global Environment, or null when none was set. Until
 * `env move-global-environment` has run, it may still sit at its legacy key.
 */
export async function readGlobalEnvironment(): Promise<Environment | null> {
  const json =
    (await redis.get(GLOBAL_ENVIRONMENT_KEY)) ??
    (await readLegacyGlobalEnvironment());
  return json ? toInstance(JSON.parse(json), Environment) : null;
}

/** Writes the Global Environment and drops its legacy copy, if any. */
export async function writeGlobalEnvironment(environment: Environment) {
  await redis.set(GLOBAL_ENVIRONMENT_KEY, JSON.stringify(toPlain(environment)));
  if ((await redis.type(LEGACY_GLOBAL_ENVIRONMENT_KEY)) === "string") {
    await redis.del(LEGACY_GLOBAL_ENVIRONMENT_KEY);
  }
}
