import api from "app/api";
import { toPlain } from "utils/transform";
import { deploySockets, getProjectDeploy } from "packages/deploy";
import { handle } from "utils/http";
import { DeployNode } from "api/deploys/models/deploy-node";

// the inputs and outputs of one version, which the editor compares with the
// current version's before making it current (ADR 0023)
api.get(
  "/api/projects/:project/deploys/:deploy/sockets",
  handle(({ currentUser }) => async ({ params: { project, deploy } }) => {
    const version = await getProjectDeploy(currentUser, project, deploy);
    const { inputs, outputs } = deploySockets(version);
    return toPlain(
      new DeployNode({
        prefix: version.prefix,
        slug: version.slug,
        title: version.project?.title,
        deployedAt: version.deployedAt,
        inputs,
        outputs,
      })
    );
  })
);
