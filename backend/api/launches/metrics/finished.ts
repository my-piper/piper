import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { addYears } from "date-fns";
import { Response } from "express";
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
          return toPlain(metric);
        }
        return null;
      }
  )
);
