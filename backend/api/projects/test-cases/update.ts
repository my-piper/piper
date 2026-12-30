import api from "app/api";
import { toInstance, toPlain } from "utils/transform";
import { TestCaseRequest } from "models/test-case";
import { updateTestCase } from "packages/tests/test-cases";
import { handle } from "utils/http";

api.put(
  "/api/projects/:project/test-cases/:_id",
  handle(({ currentUser }) => async ({ params: { project, _id }, body }) => {
    const request = toInstance(body ?? {}, TestCaseRequest);

    return toPlain(await updateTestCase(currentUser, project, _id, request));
  })
);
