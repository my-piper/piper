import {
  GLOBAL_ENVIRONMENT_KEY,
  LEGACY_GLOBAL_ENVIRONMENT_KEY,
} from "consts/redis";
import redis from "app/redis";
import { toInstance, toPlain } from "utils/transform";
import { Environment } from "models/environment";

/**
 * The stored (encrypted) Global Environment, or null when none was set. Until
 * `env move-global-environment` has run, it may still sit at its legacy key.
 */
export async function readGlobalEnvironment(): Promise<Environment | null> {
  const json =
    (await redis.get(GLOBAL_ENVIRONMENT_KEY)) ??
    (await redis.get(LEGACY_GLOBAL_ENVIRONMENT_KEY));
  return json ? toInstance(JSON.parse(json), Environment) : null;
}

/** Writes the Global Environment and drops its legacy copy. */
export async function writeGlobalEnvironment(environment: Environment) {
  await redis.set(GLOBAL_ENVIRONMENT_KEY, JSON.stringify(toPlain(environment)));
  await redis.del(LEGACY_GLOBAL_ENVIRONMENT_KEY);
}
