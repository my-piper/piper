import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { loadProject } from "packages/access";
import { handle } from "utils/http";

api.post(
  "/api/projects/:_id/assistant/clear",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    const project = await loadProject(currentUser, _id, "edit", {
      _id: 1,
      title: 1,
      pipeline: 1,
    });

    await mongo.chatMessages.deleteMany({ project: project._id });
    return null;
  })
);
