import api from "app/api";
import { deleteVersion } from "packages/deploy";
import { handle } from "utils/http";

// deletes a version that isn't current; removing a whole Deploy address is
// DELETE /api/deploys/[:prefix/]:slug (ADR 0023)
api.delete(
  "/api/projects/:project/deploys/:deploy",
  handle(({ currentUser }) => async ({ params: { project, deploy } }) => {
    await deleteVersion(currentUser, project, deploy);
    return null;
  })
);
