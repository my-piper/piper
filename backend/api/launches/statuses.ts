import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { getLaunchStatuses } from "packages/launches/launch-status";
import { handle } from "utils/http";
import { LaunchStatusesQuery } from "./models/launch-statuses-query";

// The status of each listed Launch the user may see, for lists that follow
// their running Launches: `?ids=a,b,c`, at most MAX_STATUS_IDS. Registered
// before `/api/launches/:_id`, which would take "status" for a Launch id.
api.get(
  "/api/launches/status",
  handle(({ currentUser }) => async ({ query }) => {
    const filter = toInstance(query, LaunchStatusesQuery);
    await validate(filter);
    return (await getLaunchStatuses(currentUser, filter.ids)).map((status) =>
      toPlain(status)
    );
  })
);
