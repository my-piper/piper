import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toInstance, validate } from "core-kit/packages/transform";
import escapeRegExp from "lodash/escapeRegExp";
import { accessibleProjects } from "packages/access";
import { withTeamNames } from "packages/projects/teams";
import { checkLogged, handle } from "utils/http";
import { ProjectsFilter } from "./models/projects-filter";

const PAGE_SIZE = 20;
// the `team` filter value for projects without a Team
const PERSONAL = "personal";

api.get(
  "/api/projects",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, ProjectsFilter);
    await validate(filter);

    const { tags, group, ungrouped, search, team, cursor } = filter;

    const projects = await mongo.projects
      .find<{ team?: { _id?: string; name?: string } | null }>(
        {
          ...(search
            ? { title: { $regex: new RegExp(escapeRegExp(search), "i") } }
            : {}),
          ...(tags?.length > 0 ? { tags: { $all: tags } } : {}),
          ...(group ? { group } : ungrouped ? { group: null } : {}),
          ...(team === PERSONAL
            ? { "team._id": null }
            : team
              ? { "team._id": team }
              : {}),
          ...(cursor ? { cursor: { $lt: cursor } } : {}),
          ...(await accessibleProjects(currentUser)),
        },
        {
          projection: {
            _id: 1,
            tags: 1,
            group: 1,
            team: 1,
            createdAt: 1,
            createdBy: 1,
            title: 1,
            updatedAt: 1,
            updatedBy: 1,
            "pipeline.thumbnail": 1,
            "pipeline.description": 1,
            "pipeline.version": 1,
            cursor: 1,
          },
        }
      )
      .sort({ cursor: -1 })
      .limit(PAGE_SIZE)
      .toArray();

    return await withTeamNames(projects);
  })
);
