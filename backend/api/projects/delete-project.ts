import api from "app/api";
import mongo from "app/mongo";
import { Project } from "models/project";
import { checkProjectOwner } from "packages/projects/access";
import { checkLogged, handle, toModel } from "utils/http";

api.delete(
  "/api/projects/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);

    const project = toModel(
      await mongo.projects.findOne(
        {
          _id,
        },
        {
          projection: {
            createdBy: 1,
          },
        }
      ),
      Project
    );
    checkProjectOwner(currentUser, project);

    await mongo.projects.deleteOne({ _id });
    return null;
  })
);
