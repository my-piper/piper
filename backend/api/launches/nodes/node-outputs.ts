import api from "app/api";
import { liveState } from "packages/launches/live-state";
import { handle } from "utils/http";
import { loadLaunch } from "packages/access";

api.get(
  "/api/launches/:launch/:node/outputs",
  handle(({ currentUser }) => async ({ params: { launch, node } }) => {
    await loadLaunch(currentUser, launch, "view");

    // sent as the stored JSON text, as before
    const data = await liveState.nodeOutputs(launch, node);
    return data ? JSON.stringify(data) : {};
  })
);
