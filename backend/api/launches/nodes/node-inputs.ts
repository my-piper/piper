import api from "app/api";
import { handle } from "utils/http";
import { loadLaunch } from "packages/access";
import { nodeInputs } from "packages/launches/node-reads";

api.get(
  "/api/launches/:launch/:node/inputs",
  handle(({ currentUser }) => async ({ params }) => {
    await loadLaunch(currentUser, params.launch, "view");
    return await nodeInputs(params.launch, params.node);
  })
);
