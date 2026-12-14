import api from "app/api";
import { nodeValue } from "packages/launches/node-reads";
import { handle } from "utils/http";
import { loadLaunch } from "packages/access";

api.get(
  "/api/launches/:launch/nodes/:node/state",
  handle(({ currentUser }) => async ({ params: { launch, node } }) => {
    await loadLaunch(currentUser, launch, "view");

    // sent as the stored JSON text, as before
    const data = await nodeValue(launch, node, "state");
    return data ? JSON.stringify(data) : null;
  })
);
