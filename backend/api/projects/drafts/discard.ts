import api from "app/api";
import { discardDraft } from "packages/deploy/drafts";
import { handle } from "utils/http";

const discard = handle(
  ({ currentUser }) =>
    async ({ params: { project, prefix, slug } }) => {
      await discardDraft(currentUser, project, { prefix, slug });
      return null;
    }
);

api.delete("/api/projects/:project/drafts/:slug", discard);
api.delete("/api/projects/:project/drafts/:prefix/:slug", discard);
