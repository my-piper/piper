import ajv from "app/ajv";
import mongo from "app/mongo";
import { toInstance, toPlain, validate } from "utils/transform";
import { DataError, NotFoundError } from "types/errors";
import { patch } from "jsondiffpatch/with-text-diffs";
import assign from "lodash/assign";
import { LaunchRequest, NodeToLaunch } from "models/launch-request";
import { PatchProject } from "models/patch-project";
import { Pipeline } from "models/pipeline";
import { Project } from "models/project";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import {
  applyProjectDelta,
  pruneProjectEnvironment,
} from "packages/environment/project-environment";
import SCHEMAS from "schemas/compiled.json" with { type: "json" };
import { Primitive } from "types/primitive";
import { isAdmin } from "utils/roles";
import { sid } from "utils/string";
import { checkTitleFree, cleanTitle, titleConflict } from "./titles";

function staleRevision(revision: string) {
  return new DataError(`Version on sever is more fresh version ${revision}`);
}

/**
 * Applies the deltas of the pipeline, the launch request and the Project
 * Environment to a Project the user may edit, over the revision the client
 * has (ADR 0012). Returns what was written: the new revision, and each
 * field the request changed or the server changed with it (the title and
 * tags of a patched pipeline, an Environment pruned to a new pipeline). The
 * Environment is the stored, encrypted one.
 */
export async function patchProject(
  currentUser: User,
  _id: string,
  revision: string,
  request: PatchProject
): Promise<Project> {
  const project = await loadProject(currentUser, _id, "edit", {
    revision: 1,
    ...(request.launchRequest ? { launchRequest: 1 } : {}),
    // the Project Environment is pruned to what the pipeline declares
    ...(request.pipeline || request.environment
      ? { title: 1, pipeline: 1, environment: 1 }
      : {}),
  });
  if (revision !== project.revision) {
    throw staleRevision(project.revision);
  }

  const update = new Project({
    revision: sid(),
    updatedBy: new User({ _id: currentUser._id }),
    updatedAt: new Date(),
  });

  if (request.pipeline) {
    const forPatch = toPlain(project.pipeline);
    patch(forPatch, request.pipeline);

    const validate = ajv.compile(SCHEMAS.pipeline);
    if (!validate(forPatch)) {
      const { errors } = validate;
      console.error(JSON.stringify(forPatch, null, "\t"));
      throw new DataError(
        "Pipeline schema invalid",
        errors.map((e) =>
          [
            e.propertyName || e.instancePath || e.schemaPath,
            e.message,
            JSON.stringify(e.params),
          ].join(": ")
        )
      );
    }

    const patched = toInstance(forPatch, Pipeline);
    // an empty array, not undefined: toPlain drops undefined, and $set would
    // keep the tags the pipeline no longer has
    const tags = patched.tags ?? [];
    const title = cleanTitle(patched.name);

    // only admins add or change the pipeline script; others may still edit
    // the rest of a pipeline that has one
    const scriptChanged =
      (patched.script || null) !== (project.pipeline?.script || null);
    if (scriptChanged && !!patched.script && !isAdmin(currentUser)) {
      throw new DataError("You can't edit pipeline script");
    }

    assign(update, {
      title,
      tags,
      pipeline: patched,
    });
  }

  if (request.launchRequest) {
    const forPatch = toPlain(
      project.launchRequest ??
        new LaunchRequest({
          inputs: new Map<string, Primitive>(),
          nodes: new Map<string, NodeToLaunch>(),
        })
    );
    patch(forPatch, request.launchRequest);

    const patched = toInstance(forPatch, LaunchRequest);
    await validate(patched);

    assign(update, { launchRequest: patched });
  }

  if (request.environment) {
    const environment = await applyProjectDelta(
      project.environment,
      request.environment,
      update.pipeline ?? project.pipeline
    );
    assign(update, { environment });
  } else if (
    update.pipeline &&
    project.environment &&
    pruneProjectEnvironment(project.environment, update.pipeline)
  ) {
    // values stay encrypted: pruning only drops names
    assign(update, { environment: project.environment });
  }

  // a rename may not take the title of another project of the same owner
  if (update.title !== undefined && update.title !== project.title) {
    await checkTitleFree(update.title, project.createdBy._id, _id);
  }
  // written only over the revision read above: of two saves from the same
  // revision the second matches nothing and is refused (ADR 0012)
  const { matchedCount } = await mongo.projects
    .updateOne({ _id, revision }, { $set: toPlain(update) })
    .catch((e) => {
      throw titleConflict(e);
    });
  if (matchedCount <= 0) {
    const current = await mongo.projects.findOne<{ revision: string }>(
      { _id },
      { projection: { revision: 1 } }
    );
    if (!current) {
      throw new NotFoundError();
    }
    throw staleRevision(current.revision);
  }

  return update;
}
