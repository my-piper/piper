import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { addYears } from "date-fns";
import { Response } from "express";
import { getLaunchRun } from "packages/launches/get-launch-run";
import { handle } from "utils/http";

// The recorded outcome of a finished launch (one row per launch, written by
// recordLaunchRun), or null while it is unfinished or after the row expired.
api.get(
  "/api/launches/:launch/run",
  handle(
    ({ currentUser }) =>
      async ({ params: { launch } }, resp: Response) => {
        const run = await getLaunchRun(currentUser, launch);

        if (!run) {
          return null;
        }
        // Sent here: a returned answer gets handle()'s no-cache headers, and a
        // recorded run never changes.
        resp
          .set({
            // Private: the answer depends on who asks (loadLaunch).
            "Cache-Control": "private, max-age=31536000, immutable",
            Expires: addYears(new Date(), 1).toUTCString(),
          })
          .send(toPlain(run));
      }
  )
);
