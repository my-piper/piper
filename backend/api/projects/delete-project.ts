import api from "app/api";
import mongo from "app/mongo";
import { loadProject } from "packages/access";
import { handle } from "utils/http";

api.delete(
  "/api/projects/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    await loadProject(currentUser, _id, "remove");

    await mongo.projects.deleteOne({ _id });
    return null;
  })
);
