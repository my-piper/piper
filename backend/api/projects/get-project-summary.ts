import api from "app/api";
import mongo from "app/mongo";
import { toPlain } from "core-kit/packages/transform";
import { Project, ProjectSummary } from "models/project";
import {
  checkProjectAccess,
  PROJECT_ACCESS_FIELDS,
} from "packages/projects/access";
import { checkLogged, handle, toModel } from "utils/http";

api.get(
  "/api/projects/:_id/summary",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);
    await checkProjectAccess(
      currentUser,
      toModel(
        await mongo.projects.findOne(
          { _id: _id },
          { projection: PROJECT_ACCESS_FIELDS }
        ),
        Project
      )
    );

    const summary = toModel(
      {
        comments: await mongo.projectComments.countDocuments({ project: _id }),
      },
      ProjectSummary
    );

    return toPlain(summary);
  })
);
