import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { TestRunsFilter } from "models/test-run";
import { listTestRuns } from "packages/tests/test-runs";
import { handle } from "utils/http";

api.get(
  "/api/projects/:project/test-runs",
  handle(({ currentUser }) => async ({ params: { project }, query }) => {
    const filter = toInstance(query, TestRunsFilter);
    await validate(filter);

    const { cursor, limit, target } = filter;
    return toPlain(
      await listTestRuns(currentUser, project, { cursor, limit, target })
    );
  })
);
