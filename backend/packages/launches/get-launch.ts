import mongo from "app/mongo";
import assign from "lodash/assign";
import { User } from "models/user";
import { loadLaunch } from "packages/access/launches";
import {
  allowsProject,
  PROJECT_ACCESS_FIELDS,
  ProjectRef,
} from "packages/access/projects";
import { withTeamNames } from "packages/projects/teams";
import * as launching from "./launching";
import { StoredLaunch } from "./stored-launch";

/**
 * A Launch the user may see, as stored, with its pipeline while it is live
 * and the current Team of its Project.
 */
export async function getLaunch(
  currentUser: User,
  _id: string
): Promise<StoredLaunch> {
  const launch = await loadLaunch<StoredLaunch>(
    currentUser,
    _id,
    "view",
    "all"
  );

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
}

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
