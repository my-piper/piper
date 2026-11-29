import api from "app/api";
import { liveState } from "packages/launches/live-state";
import { handle } from "utils/http";
import { loadLaunch } from "packages/access";

api.get(
  "/api/launches/:_id/heartbeat",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    await loadLaunch(currentUser, _id, "edit");

    return await liveState.heartbeat(_id);
  })
);
