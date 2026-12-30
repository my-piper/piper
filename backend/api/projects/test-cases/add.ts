import api from "app/api";
import { toInstance, toPlain } from "utils/transform";
import { TestCaseRequest } from "models/test-case";
import { addTestCase } from "packages/tests/test-cases";
import { handle } from "utils/http";

api.post(
  "/api/projects/:project/test-cases",
  handle(({ currentUser }) => async ({ params: { project }, body }) => {
    const request = toInstance(body ?? {}, TestCaseRequest);

    return toPlain(await addTestCase(currentUser, project, request));
  })
);
