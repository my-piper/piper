import { GLOBAL_ENVIRONMENT_KEY } from "consts/redis";
import redis from "core-kit/packages/redis";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { Environment } from "models/environment";

/** The stored (encrypted) Global Environment, or null when none was set. */
export async function readGlobalEnvironment(): Promise<Environment | null> {
  const json = await redis.get(GLOBAL_ENVIRONMENT_KEY);
  return json ? toInstance(JSON.parse(json), Environment) : null;
}

export async function writeGlobalEnvironment(environment: Environment) {
  await redis.set(GLOBAL_ENVIRONMENT_KEY, JSON.stringify(toPlain(environment)));
}
