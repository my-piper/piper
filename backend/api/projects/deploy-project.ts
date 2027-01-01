import api from "app/api";
import "reflect-metadata";
import * as deploys from "packages/deploy";
import { handle } from "utils/http";

api.post(
  "/api/projects/:_id/deploy",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    await deploys.deployProject(currentUser, _id, body);
    return null;
  })
);
