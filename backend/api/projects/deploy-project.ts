import api from "app/api";
import { toInstance, validate } from "utils/transform";
import { DeployRequest } from "models/deploy-request";
import "reflect-metadata";
import { loadProject } from "packages/access";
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

    const request = toInstance(body, DeployRequest);
    await validate(request);

    // an address the Project holds is its own; a new one is the user's own
    // prefix or none, any prefix for admins (#775)
    await deploys.checkAddress(currentUser, project._id, request);

    // a scope id belongs to the Project that first used it (ADR 0033)
    await deploys.usingScope(currentUser, project._id, request.scope, () =>
      deploys.freeze(project, request, currentUser)
    );
    return null;
  })
);
