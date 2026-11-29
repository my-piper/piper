import { DataError, NotFoundError } from "core-kit/types/errors";
import {
  readGlobalEnvironment,
  writeGlobalEnvironment,
} from "./global-environment-store";

/** Renames a Variable of the Global Environment to a free name. */
export async function renameGlobalVariable(key: string, name: string) {
  const environment = await readGlobalEnvironment();
  if (!environment) {
    throw new NotFoundError();
  }

  const { variables } = environment;
  if (!variables.has(key)) {
    throw new NotFoundError();
  }
  if (variables.has(name)) {
    throw new DataError(`Variable ${name} already exists`);
  }
  variables.set(name, variables.get(key));
  variables.delete(key);
  environment.visible = environment.visible?.map((visible) =>
    visible === key ? name : visible
  );
  await writeGlobalEnvironment(environment);
}
