import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { addYears } from "date-fns";
import { Response } from "express";
import { PipelineFinishedMetric } from "models/pipeline-finished-metric";
import { getFinishedMetric } from "packages/launches/get-finished-metric";
import { handle } from "utils/http";

api.get(
  "/api/launches/:launch/metrics/finished",
  handle(
    ({ currentUser }) =>
      async ({ params: { launch } }, resp: Response) => {
        const metric = await getFinishedMetric(currentUser, launch);

        if (metric) {
          resp.set({
            // Private: the answer depends on who asks (loadLaunch).
            "Cache-Control": "private, max-age=31536000, immutable",
            Expires: addYears(new Date(), 1).toUTCString(),
            etag: false,
          });
          return finishedMetricResponse(metric);
        }
        return null;
      }
  )
);

// The plain metric with its date as ISO 8601 in UTC: toPlain writes it in the
// zone-less ClickHouse form, which a browser would read as local time (#506).
function finishedMetricResponse(metric: PipelineFinishedMetric) {
  return {
    ...toPlain(metric),
    finishedAt: metric.finishedAt?.toISOString(),
  };
}
