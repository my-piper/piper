import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { loadProject } from "packages/access";
import { handle } from "utils/http";

api.get(
  "/api/projects/:_id/assistant/chat",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    const project = await loadProject(currentUser, _id, "view", {
      _id: 1,
      title: 1,
      pipeline: 1,
    });

    return await mongo.chatMessages
      .find(
        { project: project._id },
        {
          projection: {
            _id: 1,
            project: 1,
            createdAt: 1,
            from: 1,
            message: 1,
            changes: 1,
          },
        }
      )
      .sort({ createdAt: 1 })
      .toArray();
  })
);
