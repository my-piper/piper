import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { TestCasesFilter } from "models/test-case";
import { listTestCases } from "packages/tests/test-cases";
import { handle } from "utils/http";

api.get(
  "/api/projects/:project/test-cases",
  handle(({ currentUser }) => async ({ params: { project }, query }) => {
    const filter = toInstance(query, TestCasesFilter);
    await validate(filter);

    const { cursor, limit } = filter;
    return toPlain(
      await listTestCases(currentUser, project, { cursor, limit })
    );
  })
);
