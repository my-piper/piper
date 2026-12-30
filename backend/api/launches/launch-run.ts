import api from "app/api";
import { toPlain } from "utils/transform";
import { addYears } from "date-fns";
import { Response } from "express";
import { LaunchRun } from "models/launch-run";
import { getLaunchRun } from "packages/launches/get-launch-run";
import { handle } from "utils/http";

// The recorded outcome of a finished launch (one row per launch, written by
// recordLaunchRun), or null while it is unfinished or after the row expired.
// The Launch of a Test Case never has one (ADR 0040): its Test Run tells how
// it ended.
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
          .send(launchRunResponse(run));
      }
  )
);

// The plain run with its dates as ISO 8601 in UTC: toPlain writes them in the
// zone-less ClickHouse form, which a browser would read as local time (#503).
// The cause only for an interrupted run that has one: ClickHouse reads "" for
// every other row.
function launchRunResponse(run: LaunchRun) {
  const { interruptCause, ...plain } = toPlain(run) as {
    interruptCause?: string;
  };
  return {
    ...plain,
    ...(run.status === "interrupted" && interruptCause && { interruptCause }),
    launchedAt: run.launchedAt?.toISOString(),
    startedAt: run.startedAt?.toISOString(),
    finishedAt: run.finishedAt?.toISOString(),
  };
}
