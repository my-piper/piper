import api from "app/api";
import { makeCurrent } from "packages/deploy";
import { handle } from "utils/http";

// rolls the version's address back or forward to it (ADR 0023)
api.post(
  "/api/projects/:project/deploys/:deploy/current",
  handle(({ currentUser }) => async ({ params: { project, deploy } }) => {
    await makeCurrent(currentUser, project, deploy);
    return null;
  })
);
