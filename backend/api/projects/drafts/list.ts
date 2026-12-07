import api from "app/api";
import { toPlain } from "utils/transform";
import { listAllDrafts, listProjectDrafts } from "packages/deploy/drafts";
import { handle } from "utils/http";

// every Draft awaiting publish, for admins
api.get(
  "/api/projects/drafts",
  handle(({ currentUser }) => async () => {
    return toPlain(await listAllDrafts(currentUser));
  })
);

api.get(
  "/api/projects/:project/drafts",
  handle(({ currentUser }) => async ({ params: { project } }) => {
    return toPlain(await listProjectDrafts(currentUser, project));
  })
);
