import api from "app/api";
import { listOutputMetrics } from "packages/launches/list-output-metrics";
import { handle } from "utils/http";

api.get(
  "/api/launches/:launch/metrics/outputs",
  handle(({ currentUser }) => async ({ params: { launch } }) => {
    return await listOutputMetrics(currentUser, launch);
  })
);
