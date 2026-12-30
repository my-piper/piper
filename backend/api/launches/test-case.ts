import api from "app/api";
import { toPlain } from "utils/transform";
import { testCaseFromLaunch } from "packages/tests/from-launch";
import { handle } from "utils/http";

// a Test Case drafted from an ended Launch, to save on its Project (ADR 0040)
api.get(
  "/api/launches/:id/test-case",
  handle(({ currentUser }) => async ({ params: { id } }) => {
    return toPlain(await testCaseFromLaunch(currentUser, id));
  })
);
