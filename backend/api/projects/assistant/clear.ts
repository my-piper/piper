import api from "app/api";
import mongo from "app/mongo";
import { toModel } from "core-kit/packages/transform";
import { Project } from "models/project";
import {
  checkProjectAccess,
  PROJECT_ACCESS_FIELDS,
} from "packages/projects/access";
import { checkLogged, handle } from "utils/http";

api.post(
  "/api/projects/:_id/assistant/clear",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);

    const project = toModel(
      await mongo.projects.findOne(
        {
          _id,
        },
        {
          projection: {
            _id: 1,
            title: 1,
            pipeline: 1,
            ...PROJECT_ACCESS_FIELDS,
          },
        }
      ),
      Project
    );

    await checkProjectAccess(currentUser, project);

    await mongo.chatMessages.deleteMany({ project: project._id });
    return null;
  })
);
