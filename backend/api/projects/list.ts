import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { listProjects } from "packages/projects/list-projects";
import { checkLogged, handle } from "utils/http";
import { ProjectsFilter } from "./models/projects-filter";

api.get(
  "/api/projects",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, ProjectsFilter);
    await validate(filter);

    const { tags, group, ungrouped, search, team, archived, cursor, limit } =
      filter;
    return toPlain(
      await listProjects(currentUser, {
        tags,
        group,
        ungrouped,
        search,
        team,
        archived,
        cursor,
        limit,
      })
    );
  })
);
