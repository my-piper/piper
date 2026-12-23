import { toInstance, toPlain } from "utils/transform";
import { DataError } from "types/errors";
import { LaunchRequest } from "models/launch-request";
import { Pipeline } from "models/pipeline";
import { User } from "models/user";
import { englishDocument } from "packages/localized-text/to-plain-english";
import { longEnoughTitle } from "packages/projects/titles";
import { createImportedProject } from "../create-imported-project";
import { PipelineSource, readPipelineSource } from "../read-pipeline-source";
import { adoptNodes } from "./adopt-nodes";

/** The import with its Localized Text, which v1 wrote, in plain English. */
function toEnglishSource({ pipeline, launchRequest }: PipelineSource) {
  const { plain } = englishDocument({
    pipeline: toPlain(pipeline),
    launchRequest: launchRequest && toPlain(launchRequest),
  });
  const english = toInstance(plain.pipeline, Pipeline);
  // the schema allowed the name with its translations; English may be too short
  if (english.name !== pipeline.name) {
    english.name = longEnoughTitle(english.name);
  }
  return {
    pipeline: english,
    launchRequest:
      plain.launchRequest && toInstance(plain.launchRequest, LaunchRequest),
  };
}

/**
 * Imports a Pipeline copied from Piper v1 as a new Project, its Nodes brought
 * onto what this Piper runs (see `adoptNodes`) and its texts into plain
 * English. Nothing is saved when any Node can't be brought over: the DataError
 * lists every problem. The new Project is answered with `warnings` naming the
 * Script Nodes to rewrite.
 */
export async function importV1Pipeline(user: User, source: string) {
  const imported = await readPipelineSource(source);
  const { problems, warnings } = await adoptNodes(imported.pipeline);
  if (problems.length > 0) {
    throw new DataError("Pipeline can't be imported", problems);
  }
  return {
    ...(await createImportedProject(user, toEnglishSource(imported))),
    warnings,
  };
}
