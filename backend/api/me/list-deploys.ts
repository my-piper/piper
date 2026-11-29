import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { DeployNode } from "api/deploys/models/deploy-node";
import { listPickableDeploys } from "packages/deploy/list-pickable-deploys";
import { checkLogged, handle } from "utils/http";

api.get(
  "/api/me/deploys",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    const deploys = await listPickableDeploys(currentUser);
    return deploys.map(({ prefix, slug, deployedAt, project }) =>
      toPlain(
        new DeployNode({ prefix, slug, deployedAt, title: project?.title })
      )
    );
  })
);
