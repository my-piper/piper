import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { DataError } from "types/errors";
import { StartTestRun } from "models/test-run";
import { startTestRun } from "packages/tests/test-runs";
import { handle } from "utils/http";

api.post(
  "/api/projects/:project/test-runs",
  handle(
    ({ currentUser, credential }) =>
      async ({ params: { project }, body }) => {
        const request = toInstance(body ?? {}, StartTestRun);
        await validate(request);
        // a Draft is tested from the web app only: an API Token is refused,
        // so no script or agent calls a Deploy before it is published
        // (ADR 0021)
        if (request.draft && currentUser && credential !== "userToken") {
          throw new DataError("A Draft can only be tested in Piper");
        }

        return toPlain(await startTestRun(currentUser, project, request));
      }
  )
);
