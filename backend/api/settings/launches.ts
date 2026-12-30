import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { LaunchSettingsQuery, LaunchSettingsUpdate } from "models/settings";
import {
  describeLaunchSettings,
  updateLaunchSettings,
} from "packages/settings/launch-settings";
import { checkAdmin, handle } from "utils/http";

api.get(
  "/api/settings/launches",
  handle(({ currentUser }) => async ({ query }) => {
    checkAdmin(currentUser);

    const request = toInstance(query, LaunchSettingsQuery);
    await validate(request);

    return toPlain(
      await describeLaunchSettings(request.keepDays, request.keepTestRuns)
    );
  })
);

api.put(
  "/api/settings/launches",
  handle(({ currentUser }) => async ({ body }) => {
    checkAdmin(currentUser);

    const request = toInstance(body as object, LaunchSettingsUpdate);
    await validate(request);

    return toPlain(await updateLaunchSettings(currentUser._id, request));
  })
);
