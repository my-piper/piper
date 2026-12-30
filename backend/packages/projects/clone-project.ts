import ajv from "app/ajv";
import mongo from "app/mongo";
import { toInstance, toPlain } from "utils/transform";
import { ConflictError, DataError } from "types/errors";
import { Environment } from "models/environment";
import { Pipeline } from "models/pipeline";
import { Project, ProjectTeam } from "models/project";
import { User } from "models/user";
import { allowsProject, loadProject } from "packages/access";
import {
  copyTestCases,
  deleteProjectTestCases,
} from "packages/tests/test-cases";
import SCHEMAS from "schemas/compiled.json" with { type: "json" };
import { ulid } from "ulid";
import { sid } from "utils/string";
import { cleanProjectTeam } from "./teams";
import {
  checkTitleFree,
  cleanTitle,
  freeCopyTitle,
  titleConflict,
} from "./titles";

/** What the user may choose for a clone; everything else comes from the source. */
export type CloneProjectRequest = {
  title?: string;
  team?: { _id?: unknown } | null;
};

/**
 * The stored Environment a clone gets. The source's owner and admins get it
 * whole; anyone else, who could only run with the secrets, gets the Visible
 * Variables, other non-string values and bindings, without the Secret
 * Variables, which then read the Global Variable of the same name.
 */
function cloneEnvironment(stored: Environment, keepSecrets: boolean) {
  const environment = toInstance(toPlain(stored), Environment);
  if (keepSecrets) {
    return environment;
  }
  const visible = new Set(environment.visible ?? []);
  for (const [name, value] of environment.variables ?? new Map()) {
    if (typeof value === "string" && !visible.has(name)) {
      environment.variables.delete(name);
    }
  }
  return environment;
}

/**
 * Creates a Project owned by the user from a copy of the pipeline, launch
 * request, tags, group and Environment of a Project the user may open. The
 * clone is personal unless `request.team` names a Team the user is a member
 * of. An explicit title must be free; without one the clone is named
 * `<title> (copy)`, numbered on conflict. The pipeline takes the new title.
 * The clone gets a copy of the source's Test Cases (ADR 0040). Deploys,
 * comments, launches, Test Runs and stats stay with the source.
 */
export async function cloneProject(
  currentUser: User,
  _id: string,
  request: CloneProjectRequest = {}
): Promise<Project> {
  const source = await loadProject(currentUser, _id, "view", "all");
  const team = await cleanProjectTeam(currentUser, request.team);

  const owner = currentUser._id;
  const keepSecrets = await allowsProject(currentUser, source, "transfer");
  const store = (title: string) =>
    storeClone(source, title, owner, team, keepSecrets);

  if (request.title !== undefined && request.title !== null) {
    if (typeof request.title !== "string") {
      throw new DataError("Project title must be a string");
    }
    return await store(cleanTitle(request.title));
  }
  // a concurrent clone may take the free copy title first: take the next one
  for (let attempt = 1; ; attempt++) {
    try {
      return await store(await freeCopyTitle(source.title, owner));
    } catch (e) {
      if (
        !(e instanceof ConflictError) ||
        attempt >= GENERATED_TITLE_ATTEMPTS
      ) {
        throw e;
      }
    }
  }
}

/** How often a clone without a title retries a copy title taken meanwhile. */
const GENERATED_TITLE_ATTEMPTS = 5;

/** Writes the clone of `source` under `title`; a taken title is a ConflictError. */
async function storeClone(
  source: Project,
  title: string,
  owner: string,
  team: ProjectTeam | null,
  keepSecrets: boolean
): Promise<Project> {
  const pipeline = toInstance(toPlain(source.pipeline), Pipeline);
  if (pipeline) {
    pipeline.name = title;
  }

  const project = new Project({
    _id: sid(),
    revision: sid(),
    createdAt: new Date(),
    createdBy: new User({ _id: owner }),
    title,
    tags: source.tags,
    ...(source.group ? { group: source.group } : {}),
    pipeline,
    launchRequest: source.launchRequest,
    ...(source.environment
      ? { environment: cloneEnvironment(source.environment, keepSecrets) }
      : {}),
    ...(team ? { team } : {}),
    cursor: ulid(),
  });
  const plain = toPlain(project) as Record<string, unknown>;
  // the spec describes the Project without its Environment, stored as is
  const { environment: _environment, ...described } = plain;
  const validate = ajv.compile(SCHEMAS.project);
  if (!validate(described)) {
    const { errors } = validate;
    throw new DataError(
      "Project schema invalid",
      errors.map(
        (e) =>
          `${e.propertyName || e.instancePath || e.schemaPath}: ${e.message}`
      )
    );
  }
  await checkTitleFree(title, owner);
  try {
    await mongo.projects.insertOne(plain as { _id: string });
  } catch (e) {
    throw titleConflict(e);
  }
  // after the Project, so there are never tests without one; a failed copy
  // takes the clone back, or a retry would find its title taken
  try {
    await copyTestCases(source._id, project._id, owner);
  } catch (e) {
    await deleteProjectTestCases(project._id);
    await mongo.projects.deleteOne({ _id: project._id });
    throw e;
  }

  return project;
}
