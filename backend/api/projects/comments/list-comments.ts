import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toInstance, validate } from "core-kit/packages/transform";
import { ProjectCommentsFilter } from "models/project";
import { loadProject } from "packages/access";
import { handle } from "utils/http";

api.get(
  "/api/projects/:project/comments",
  handle(({ currentUser }) => async ({ params: { project }, query }) => {
    await loadProject(currentUser, project, "view");

    const filter = toInstance(query, ProjectCommentsFilter);
    await validate(filter);

    const { cursor } = filter;

    return await mongo.projectComments
      .find({ project, ...(cursor ? { _id: { $lt: cursor } } : {}) })
      .sort({ _id: -1 })
      .limit(20)
      .toArray();
  })
);
