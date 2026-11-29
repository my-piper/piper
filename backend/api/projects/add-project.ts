import ajv from "app/ajv";
import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import { Project } from "models/project";
import { User } from "models/user";
import { cleanProjectTeam } from "packages/projects/teams";
import { checkTitleFree, titleConflict } from "packages/projects/titles";
import SCHEMAS from "schemas/compiled.json" with { type: "json" };
import { ulid } from "ulid";
import { checkLogged, handle } from "utils/http";
import { sid } from "utils/string";

api.post(
  "/api/projects",
  handle(({ currentUser }) => async ({ body }) => {
    checkLogged(currentUser);

    const request = toInstance(body, Project);
    const { title, pipeline, launchRequest } = request;
    // the creator owns the project, so may share it with one of their Teams
    const team = await cleanProjectTeam(currentUser, request.team);

    const project = new Project({
      _id: sid(),
      revision: sid(),
      createdAt: new Date(),
      createdBy: (() => {
        const { _id } = currentUser;
        return new User({ _id });
      })(),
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

    delete plain["pipeline"];
    delete plain["launchRequest"];
    return plain;
  })
);
