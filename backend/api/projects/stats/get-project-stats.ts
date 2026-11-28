import api from "app/api";
import mongo from "app/mongo";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { Project } from "models/project";
import { getProjectStats } from "packages/projects/stats";
import {
  checkProjectAccess,
  PROJECT_ACCESS_FIELDS,
} from "packages/projects/access";
import { checkLogged, handle, toModel } from "utils/http";
import { DEFAULT_PERIOD } from "./consts";
import { ProjectStatsFilter } from "./models";

api.get(
  "/api/projects/:_id/stats",
  handle(({ currentUser }) => async ({ params: { _id }, query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, ProjectStatsFilter);
    await validate(filter);

    const project = toModel(
      await mongo.projects.findOne(
        { _id },
        { projection: { _id: 1, ...PROJECT_ACCESS_FIELDS } }
      ),
      Project
    );
    await checkProjectAccess(currentUser, project);

    return toPlain(
      await getProjectStats(project._id, filter.days ?? DEFAULT_PERIOD)
    );
  })
);
