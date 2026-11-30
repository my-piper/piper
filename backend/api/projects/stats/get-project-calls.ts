import api from "app/api";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { getProjectCalls } from "packages/projects/calls";
import { checkLogged, handle } from "utils/http";
import { DEFAULT_PERIOD } from "./consts";
import { ProjectCallsFilter } from "./models";

api.get(
  "/api/projects/:_id/stats/calls",
  handle(({ currentUser }) => async ({ params: { _id }, query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, ProjectCallsFilter);
    await validate(filter);

    return toPlain(
      await getProjectCalls(
        currentUser,
        _id,
        filter.path ?? [],
        filter.days ?? DEFAULT_PERIOD
      )
    );
  })
);
