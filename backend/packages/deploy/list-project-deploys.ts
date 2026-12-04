import mongo from "app/mongo";
import { Deploy } from "models/deploy";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { toModels } from "utils/models";

const PAGE_SIZE = 20;

/** The latest Deploys of a Project the user may view, newest first. */
export async function listProjectDeploys(
  currentUser: User,
  project: string
): Promise<Deploy[]> {
  await loadProject(currentUser, project, "view");

  return toModels(
    await mongo.deploys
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
            whatIsChanged: 1,
          },
        }
      )
      .sort({ deployedAt: -1 })
      .limit(PAGE_SIZE)
      .toArray(),
    Deploy
  );
}
