import api from "app/api";
import { toPlain } from "utils/transform";
import { DataError } from "types/errors";
import { testDraft } from "packages/deploy/drafts";
import { handle } from "utils/http";

// A Draft is tested from the web app only: an API Token is refused, so no
// script or agent can call a Deploy before it is published (ADR 0020). The
// body may set the launch's `inputs` and `comment`, as for a Deploy.
const test = handle(
  ({ currentUser, credential }) =>
    async ({ params: { project, prefix, slug }, body }) => {
      if (currentUser && credential !== "userToken") {
        throw new DataError("A Draft can only be tested in Piper");
      }
      const { inputs, comment } = body ?? {};
      return toPlain(
        await testDraft(
          currentUser,
          project,
          { prefix, slug },
          { inputs, comment }
        )
      );
    }
);

api.post("/api/projects/:project/drafts/:slug/launch", test);
api.post("/api/projects/:project/drafts/:prefix/:slug/launch", test);
