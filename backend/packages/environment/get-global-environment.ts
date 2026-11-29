import { Environment } from "models/environment";
import { showGlobalEnvironment } from "./global-environment";
import { readGlobalEnvironment } from "./global-environment-store";

/**
 * The Global Environment as everyone signed in sees it, with Secret values
 * hidden, or null when none was set.
 */
export async function getGlobalEnvironment(): Promise<Environment | null> {
  const stored = await readGlobalEnvironment();
  return stored ? showGlobalEnvironment(stored) : null;
}
