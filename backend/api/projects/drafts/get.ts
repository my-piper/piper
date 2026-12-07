import api from "app/api";
import { toPlain } from "utils/transform";
import { getDraft } from "packages/deploy/drafts";
import { handle } from "utils/http";

const get = handle(
  ({ currentUser }) =>
    async ({ params: { project, prefix, slug } }) => {
      return toPlain(await getDraft(currentUser, project, { prefix, slug }));
    }
);

api.get("/api/projects/:project/drafts/:slug", get);
api.get("/api/projects/:project/drafts/:prefix/:slug", get);
