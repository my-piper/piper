import { Environment } from "models/environment";
import { applyGlobalUpdate } from "./global-environment";
import {
  readGlobalEnvironment,
  writeGlobalEnvironment,
} from "./global-environment-store";

/** Sets the Variables of an update on the Global Environment. */
export async function setGlobalEnvironment(update: Environment) {
  const stored = await readGlobalEnvironment();
  await writeGlobalEnvironment(applyGlobalUpdate(stored ?? undefined, update));
}
