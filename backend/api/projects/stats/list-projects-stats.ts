import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { getProjectsRunsSummary } from "packages/projects/stats";
import { accessibleProjects } from "packages/access";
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
    if (projects.length === 0) {
      return [];
    }

    const visible = (
      await mongo.projects
        .find(
          {
            _id: { $in: projects },
            ...(await accessibleProjects(currentUser)),
          },
          { projection: { _id: 1 } }
        )
        .toArray()
    ).map(({ _id }) => _id as string);

    return toPlain(await getProjectsRunsSummary(visible, days));
  })
);
