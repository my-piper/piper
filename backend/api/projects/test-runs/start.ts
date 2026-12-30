import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { StartTestRun } from "models/test-run";
import { startTestRun } from "packages/tests/test-runs";
import { handle } from "utils/http";

api.post(
  "/api/projects/:project/test-runs",
  handle(({ currentUser }) => async ({ params: { project }, body }) => {
    const request = toInstance(body ?? {}, StartTestRun);
    await validate(request);

    return toPlain(await startTestRun(currentUser, project, request));
  })
);
