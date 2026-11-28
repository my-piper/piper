import api from "app/api";
import mongo from "app/mongo";
import { toInstance } from "core-kit/packages/transform";
import assign from "lodash/assign";
import { Launch } from "models/launch";
import { checkLaunchAccess } from "packages/launches/access";
import * as launching from "packages/launches/launching";
import { withTeamNames } from "packages/projects/access";
import { checkLogged, handle } from "utils/http";

api.get(
  "/api/launches/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);

    const launch = await mongo.launches.findOne<{
      project?: { _id?: string; team?: { _id?: string; name?: string } };
    }>({ _id });
    await checkLaunchAccess(currentUser, launch && toInstance(launch, Launch));

    try {
      const { pipeline } = (await launching.getPlain(_id)) as {
        pipeline: object;
      };
      assign(launch, { pipeline });
    } catch {
      // pipeline is optional in the response
    }

    await withCurrentTeam(launch.project);
    return launch;
  })
);

// The launch's copy of its Project names the Project's current Team, as the
// Team is never copied onto launches (ADR 0012); personal projects have none.
async function withCurrentTeam(
  project: { _id?: string; team?: { _id?: string; name?: string } } | null
) {
  if (!project?._id) {
    return;
  }
  delete project.team;
  const stored = await mongo.projects.findOne<{
    team?: { _id?: string } | null;
  }>({ _id: project._id }, { projection: { team: 1 } });
  if (!stored?.team?._id) {
    return;
  }
  const [named] = await withTeamNames([{ team: stored.team }]);
  if (named.team) {
    project.team = named.team;
  }
}
