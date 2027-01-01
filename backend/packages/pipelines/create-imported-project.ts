import { projectsAccess } from "packages/access/projects";
import mongo from "app/mongo";
import { toPlain } from "utils/transform";
import { LaunchRequest, NodeToLaunch } from "models/launch-request";
import { Project } from "models/project";
import { User } from "models/user";
import { cleanTitle, freeTitle, titleConflict } from "packages/projects/titles";
import { Primitive } from "types/primitive";
import { ulid } from "ulid";
import { sid } from "utils/string";
import { PipelineSource } from "./read-pipeline-source";

/**
 * Saves an imported Pipeline as a new private Project of the user, titled
 * with the Pipeline's name (numbered when another Project has it) and
 * tagged with its tags, and answers it without the Pipeline's graph and
 * with the author's name, as the projects list shows it.
 */
export async function createImportedProject(
  user: User,
  { pipeline, launchRequest }: PipelineSource
) {
  const project = new Project({
    _id: sid(),
    revision: sid(),
    createdAt: new Date(),
    createdBy: new User({ _id: user._id }),
    title: await freeTitle(cleanTitle(pipeline.name), user._id),
    tags: pipeline.tags,
    pipeline,
    launchRequest:
      launchRequest ??
      new LaunchRequest({
        inputs: new Map<string, Primitive>(),
        nodes: new Map<string, NodeToLaunch>(),
      }),
    cursor: ulid(),
  });
  const plain = toPlain(project);
  try {
    await mongo.projects.insertOne(plain as { _id: string });
  } catch (e) {
    throw titleConflict(e);
  }

  const { version, description, thumbnail } = plain["pipeline"];
  plain["pipeline"] = { version, description, thumbnail };
  delete plain["launchRequest"];
  // the importer is the current user, whose name came with the request:
  // a lookup now could fail after the Project is saved
  plain["createdBy"] = { _id: user._id, name: user.name };
  // the list shows the new row at once; no lookup for the owner either
  const [access] = await projectsAccess(user, [project]);
  plain["access"] = toPlain(access);
  return plain;
}
