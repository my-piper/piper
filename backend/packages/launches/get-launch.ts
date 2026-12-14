import mongo from "app/mongo";
import { toInstance } from "utils/transform";
import omit from "lodash/omit";
import { Launch } from "models/launch";
import { Pipeline } from "models/pipeline";
import { Project, ProjectTeam } from "models/project";
import { User } from "models/user";
import { loadLaunch } from "packages/access/launches";
import {
  allowsProject,
  PROJECT_ACCESS_FIELDS,
  ProjectRef,
} from "packages/access/projects";
import { withTeamNames } from "packages/projects/teams";
import { withUserNames } from "packages/users/user-names";
import * as launching from "./launching";

/**
 * A Launch the user may see, with its pipeline (live, else archived, ADR
 * 0025) and the current Team of its Project, without its environment: it
 * holds the Project's secrets, encrypted.
 */
export async function getLaunch(
  currentUser: User,
  _id: string
): Promise<Launch> {
  const stored = await loadLaunch<object>(currentUser, _id, "view", "all");
  const launch = toInstance(omit(stored, "environment", "archived"), Launch);

  try {
    const { pipeline } = (await launching.getPlain(_id)) as {
      pipeline: object;
    };
    launch.pipeline = toInstance(pipeline, Pipeline);
  } catch {
    // the archived pipeline, if any, stays: it is optional in the response
  }

  await withCurrentTeam(currentUser, launch.project);
  await withUserNames([launch]);
  return launch;
}

// The launch's copy of its Project names the Project's current Team, as the
// Team is never copied onto launches (ADR 0012); personal projects have none.
// Only users who may open the Project see it: a launcher removed from the
// Team, or one who launched through a Deploy, gets no Team.
async function withCurrentTeam(user: User, project: Project | null) {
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
    project.team = new ProjectTeam(named.team);
  }
}
