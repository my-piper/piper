import api from "app/api";
import { DataError } from "core-kit/types/errors";
import { liveState } from "packages/launches/live-state";
import { handle } from "utils/http";
import { loadLaunch } from "packages/access";
import { getNodeInputs } from "packages/nodes/node-io";

api.get(
  "/api/launches/:launch/:node/inputs",
  handle(({ currentUser }) => async ({ params }) => {
    await loadLaunch(currentUser, params.launch, "view");

    const launch = await liveState.get(params.launch);
    if (!launch) {
      throw new DataError("Launch is not found");
    }

    const { pipeline } = launch;

    const node = pipeline.nodes.get(params.node);
    if (!node) {
      throw new DataError("Node is not found in pipeline");
    }

    return await getNodeInputs({ launch, node })(params.node);
  })
);
