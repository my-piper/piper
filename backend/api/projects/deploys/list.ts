import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { listProjectDeploys } from "packages/deploy/list-project-deploys";
import { handle } from "utils/http";

api.get(
  "/api/projects/:project/deploys",
  handle(({ currentUser }) => async ({ params: { project } }) => {
    return toPlain(await listProjectDeploys(currentUser, project));
  })
);
