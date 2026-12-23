import { DataError } from "types/errors";
import { User } from "models/user";
import { isAdmin } from "utils/roles";
import { createImportedProject } from "./create-imported-project";
import { readPipelineSource } from "./read-pipeline-source";

/**
 * Imports a Pipeline in the current format as a new Project of the user. Only
 * an admin may bring a pipeline script, as when saving a Project.
 */
export async function importPipeline(user: User, source: string) {
  const imported = await readPipelineSource(source);
  if (imported.pipeline.script && !isAdmin(user)) {
    throw new DataError("You can't edit pipeline script");
  }
  return createImportedProject(user, imported);
}
