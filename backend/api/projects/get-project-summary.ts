import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toPlain } from "core-kit/packages/transform";
import { ProjectSummary } from "models/project";
import { loadProject } from "packages/access";
import { handle, toModel } from "utils/http";

api.get(
  "/api/projects/:_id/summary",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    await loadProject(currentUser, _id, "view");

    const summary = toModel(
      {
        comments: await mongo.projectComments.countDocuments({ project: _id }),
      },
      ProjectSummary
    );

    return toPlain(summary);
  })
);
