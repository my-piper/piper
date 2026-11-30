import api from "app/api";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { listLaunches } from "packages/launches/list-launches";
import { checkLogged, handle } from "utils/http";
import { LaunchesFilter } from "./models/launches-filter";

api.get(
  "/api/launches",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, LaunchesFilter);
    await validate(filter);

    const { project, parent, cursor } = filter;
    const launches = await listLaunches(currentUser, {
      project,
      parent,
      cursor,
    });
    return launches.map((launch) => toPlain(launch));
  })
);
