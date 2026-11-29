import {
  readGlobalEnvironment,
  writeGlobalEnvironment,
} from "./global-environment-store";

/** Removes a Variable from the Global Environment, if there is one. */
export async function removeGlobalVariable(key: string) {
  const environment = await readGlobalEnvironment();
  if (!environment) {
    return;
  }

  environment.variables?.delete(key);
  environment.visible = environment.visible?.filter((name) => name !== key);
  await writeGlobalEnvironment(environment);
}
