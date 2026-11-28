import mongo from "app/mongo";
import { toInstance } from "core-kit/packages/transform";
import { NotFoundError } from "core-kit/types/errors";
import { Launch } from "models/launch";
import { User } from "models/user";
import {
  accessibleProjects,
  canAccessProject,
  PROJECT_ACCESS_FIELDS,
  ProjectRef,
} from "packages/projects/access";
import { checkLogged, isAdmin } from "utils/http";

// A launch looks missing to everyone except the user who started it, admins
// and whoever may open its Project now (checkProjectAccess on the stored
// Project, not the launch's snapshot), directly or through a Deploy (ADR 0012).
// Without the Project only the launcher, its former owner and admins see it.
export async function checkLaunchAccess(
  user: User,
  launch: {
    launchedBy?: { _id?: string };
    project?: { _id?: string; createdBy?: { _id?: string } };
  } | null
) {
  if (!launch) {
    throw new NotFoundError();
  }
  if (launch.launchedBy?._id === user._id || isAdmin(user)) {
    return;
  }

  const _id = launch.project?._id;
  const project = _id
    ? await mongo.projects.findOne<ProjectRef>(
        { _id },
        { projection: PROJECT_ACCESS_FIELDS }
      )
    : null;
  if (!project) {
    // a deleted Project: its owner, as copied onto the launch, keeps seeing it
    if (launch.project?.createdBy?._id === user._id) {
      return;
    }
    throw new NotFoundError();
  }
  if (!(await canAccessProject(user, project))) {
    throw new NotFoundError();
  }
}

// Throws unless the user may see the launch (see checkLaunchAccess).
export async function checkLaunchVisible(
  user: User | undefined,
  _id: string
): Promise<void> {
  checkLogged(user);
  const launch = await mongo.launches.findOne(
    { _id },
    { projection: { launchedBy: 1, project: 1 } }
  );
  await checkLaunchAccess(user, launch && toInstance(launch, Launch));
}

// The Mongo filter for the launches a user sees in lists: everything for
// admins, otherwise their own and those of the projects they may open.
export async function visibleLaunches(user: User) {
  if (isAdmin(user)) {
    return {};
  }
  const projects = await mongo.projects
    .find(await accessibleProjects(user), { projection: { _id: 1 } })
    .toArray();
  return {
    $or: [
      { "launchedBy._id": user._id },
      { "project._id": { $in: projects.map(({ _id }) => _id) } },
    ],
  };
}
