import ajv from "app/ajv";
import api from "app/api";
import mongo from "app/mongo";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { DataError, NotFoundError } from "core-kit/types/errors";
import { patch } from "jsondiffpatch/with-text-diffs";
import assign from "lodash/assign";
import { LaunchRequest, NodeToLaunch } from "models/launch-request";
import { Pipeline } from "models/pipeline";
import { Project } from "models/project";
import { User } from "models/user";
import {
  applyProjectDelta,
  pruneProjectEnvironment,
} from "packages/environment/project-environment";
import {
  checkTitleFree,
  cleanTitle,
  titleConflict,
} from "packages/projects/titles";
import SCHEMAS from "schemas/compiled.json" with { type: "json" };
import { Primitive } from "types/primitive";
import {
  checkProjectAccess,
  PROJECT_ACCESS_FIELDS,
} from "packages/projects/access";
import { checkLogged, handle, isAdmin, toModel } from "utils/http";
import { sid } from "utils/string";
import { PatchProject } from "./models/update-project";

function staleRevision(revision: string) {
  return new DataError(`Version on sever is more fresh version ${revision}`);
}

api.patch(
  "/api/projects/:_id/patch/:revision",
  handle(({ currentUser }) => async ({ params: { _id, revision }, body }) => {
    checkLogged(currentUser);

    const request = body as PatchProject;
    await validate(request);

    const project = toModel(
      await mongo.projects.findOne<{ pipeline: object }>(
        {
          _id,
        },
        {
          projection: {
            revision: 1,
            ...PROJECT_ACCESS_FIELDS,
            ...(request.launchRequest ? { launchRequest: 1 } : {}),
            // the Project Environment is pruned to what the pipeline declares
            ...(request.pipeline || request.environment
              ? { title: 1, pipeline: 1, environment: 1 }
              : {}),
          },
        }
      ),
      Project
    );
    await checkProjectAccess(currentUser, project);
    if (revision !== project.revision) {
      throw staleRevision(project.revision);
    }

    const update = new Project({
      revision: sid(),
      updatedBy: (() => {
        const { _id } = currentUser;
        return new User({ _id });
      })(),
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
      const { tags, thumbnail } = patched;
      const title = cleanTitle(patched.name);

      if (!!patched.script && !isAdmin(currentUser)) {
        throw new DataError("You can't edit pipeline script");
      }

      assign(update, {
        title,
        tags,
        thumbnail,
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

    assign(project, update);

    const plain = toPlain(project);
    delete plain["_id"];
    delete plain["title"];
    delete plain["pipeline"];
    delete plain["launchRequest"];
    delete plain["environment"];

    return plain;
  })
);
