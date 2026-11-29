import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import assign from "lodash/assign";
import { User } from "models/user";
import {
  allowsProject,
  loadLaunch,
  PROJECT_ACCESS_FIELDS,
  ProjectRef,
} from "packages/access";
import * as launching from "packages/launches/launching";
import { withTeamNames } from "packages/projects/teams";
import { handle } from "utils/http";

api.get(
  "/api/launches/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    const launch = await loadLaunch<{
      project?: { _id?: string; team?: { _id?: string; name?: string } };
    }>(currentUser, _id, "view", "all");

    try {
      const { pipeline } = (await launching.getPlain(_id)) as {
        pipeline: object;
      };
      assign(launch, { pipeline });
    } catch {
      // pipeline is optional in the response
    }

    await withCurrentTeam(currentUser, launch.project);
    return launch;
  })
);

// The launch's copy of its Project names the Project's current Team, as the
// Team is never copied onto launches (ADR 0012); personal projects have none.
// Only users who may open the Project see it: a launcher removed from the
// Team, or one who launched through a Deploy, gets no Team.
async function withCurrentTeam(
  user: User,
  project: { _id?: string; team?: { _id?: string; name?: string } } | null
) {
  if (!project?._id) {
    return;
  }
  delete project.team;
  const stored = await mongo.projects.findOne<ProjectRef>(
    { _id: project._id },
    { projection: PROJECT_ACCESS_FIELDS }
  );
  if (!stored?.team?._id || !(await allowsProject(user, stored, "view"))) {
    return;
  }
  const [named] = await withTeamNames([{ team: stored.team }]);
  if (named.team) {
    project.team = named.team;
  }
}
