import api from "app/api";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { listProjectsStats } from "packages/projects/list-projects-stats";
import { checkLogged, handle } from "utils/http";
import { DEFAULT_PERIOD } from "./consts";
import { ProjectsStatsFilter } from "./models";

// registered before "/api/projects/:_id" so "stats" is not taken for an id
api.get(
  "/api/projects/stats",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, ProjectsStatsFilter);
    await validate(filter);

    const { projects = [], days = DEFAULT_PERIOD } = filter;
    return toPlain(await listProjectsStats(currentUser, projects, days));
  })
);
