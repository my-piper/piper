import api from "app/api";
import { toPlain } from "utils/transform";
import { getDraftChanges } from "packages/deploy/draft-changes";
import { handle } from "utils/http";

const changes = handle(
  ({ currentUser }) =>
    async ({ params: { project, prefix, slug } }) => {
      return toPlain(
        await getDraftChanges(currentUser, project, { prefix, slug })
      );
    }
);

// not under /drafts/:slug: "changes" may be the slug of a prefixed Draft
api.get("/api/projects/:project/draft-changes/:slug", changes);
api.get("/api/projects/:project/draft-changes/:prefix/:slug", changes);
