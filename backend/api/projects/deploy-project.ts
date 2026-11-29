import api from "app/api";
import { toInstance, validate } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import { DeployConfig } from "models/deploy-config";
import "reflect-metadata";
import { loadProject, ownsPrefix } from "packages/access";
import * as deploys from "packages/deploy";
import { handle } from "utils/http";

api.post(
  "/api/projects/:_id/deploy",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    // the owner, the members of its Team and admins may deploy it (ADR 0012);
    // the load returns `createdBy`, which the Deploy keeps
    const project = await loadProject(currentUser, _id, "deploy", {
      _id: 1,
      title: 1,
      pipeline: 1,
      launchRequest: 1,
      environment: 1,
    });

    const config = toInstance(body, DeployConfig);
    await validate(config);

    if (!ownsPrefix(currentUser, config.prefix)) {
      throw new DataError("You can't deploy this project in this prefix");
    }

    await deploys.freeze(project, config);
    return null;
  })
);
