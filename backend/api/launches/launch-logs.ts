import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { readLaunchLogs } from "packages/nodes/node-logs";
import { handle } from "utils/http";
import { loadLaunch } from "packages/access";

api.get(
  "/api/launches/:launch/logs",
  handle(({ currentUser }) => async ({ params: { launch }, query }) => {
    await loadLaunch(currentUser, launch, "view");

    const node = typeof query["node"] === "string" ? query["node"] : undefined;
    return toPlain(await readLaunchLogs(launch, node));
  })
);
