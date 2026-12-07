import api from "app/api";
import { publishDraft } from "packages/deploy/drafts";
import { handle } from "utils/http";

const publish = handle(
  ({ currentUser }) =>
    async ({ params: { project, prefix, slug }, body }) => {
      // the body names the Draft that was reviewed: `{ draftedAt }`
      await publishDraft(currentUser, project, { prefix, slug }, body ?? {});
      return null;
    }
);

api.post("/api/projects/:project/drafts/:slug/publish", publish);
api.post("/api/projects/:project/drafts/:prefix/:slug/publish", publish);
