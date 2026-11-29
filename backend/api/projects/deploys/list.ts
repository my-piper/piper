import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { loadProject } from "packages/access";
import { handle } from "utils/http";

const PAGE_SIZE = 20;

api.get(
  "/api/projects/:project/deploys",
  handle(({ currentUser }) => async ({ params: { project } }) => {
    await loadProject(currentUser, project, "view");

    return await mongo.deploys
      .find(
        {
          "project._id": project,
        },
        {
          projection: {
            _id: 1,
            slug: 1,
            prefix: 1,
            deployedAt: 1,
            cursor: 1,
          },
        }
      )
      .sort({ deployedAt: -1 })
      .limit(PAGE_SIZE)
      .toArray();
  })
);
