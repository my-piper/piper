import api from "app/api";
import { toPlain } from "utils/transform";
import { prepareDraft } from "packages/deploy/drafts";
import { handle } from "utils/http";

// the body is a deploy's: the Deploy Config and what the Draft changes
api.post(
  "/api/projects/:project/drafts",
  handle(({ currentUser }) => async ({ params: { project }, body }) => {
    return toPlain(await prepareDraft(currentUser, project, body ?? {}));
  })
);
