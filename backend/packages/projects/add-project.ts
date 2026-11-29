import ajv from "app/ajv";
import mongo from "app/mongo";
import { toPlain } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import { Project } from "models/project";
import { User } from "models/user";
import SCHEMAS from "schemas/compiled.json" with { type: "json" };
import { ulid } from "ulid";
import { sid } from "utils/string";
import { cleanProjectTeam } from "./teams";
import { checkTitleFree, titleConflict } from "./titles";

/**
 * Creates a Project owned by the user from the title, pipeline, launch
 * request and Team of `request`. The title must be free among the user's
 * Projects; the Team one the user is a member of.
 */
export async function addProject(
  currentUser: User,
  request: Project
): Promise<Project> {
  const { title, pipeline, launchRequest } = request;
  // the creator owns the project, so may share it with one of their Teams
  const team = await cleanProjectTeam(currentUser, request.team);

  const project = new Project({
    _id: sid(),
    revision: sid(),
    createdAt: new Date(),
    createdBy: new User({ _id: currentUser._id }),
    title: title?.trim(),
    tags: pipeline?.tags,
    pipeline,
    launchRequest,
    ...(team ? { team } : {}),
    cursor: ulid(),
  });
  const plain = toPlain(project);
  const validate = ajv.compile(SCHEMAS.project);
  if (!validate(plain)) {
    const { errors } = validate;
    throw new DataError(
      "Project schema invalid",
      errors.map(
        (e) =>
          `${e.propertyName || e.instancePath || e.schemaPath}: ${e.message}`
      )
    );
  }
  await checkTitleFree(project.title, currentUser._id);
  try {
    await mongo.projects.insertOne(plain as { _id: string });
  } catch (e) {
    throw titleConflict(e);
  }

  return project;
}
