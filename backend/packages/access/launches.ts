import mongo from "app/mongo";
import { NotFoundError } from "core-kit/types/errors";
import { User } from "models/user";
import { checkLogged, isAdmin } from "utils/roles";
import {
  accessibleProjects,
  allowsProject,
  LoadFields,
  PROJECT_ACCESS_FIELDS,
  ProjectRef,
} from "./projects";

/**
 * What a user wants to do with a Launch: read it (`view`), act on it while it
 * runs (`edit`: interrupt, heartbeat) or delete it (`remove`). All three have
 * one rule today.
 */
export type LaunchIntent = "view" | "edit" | "remove";

/** The stored fields of a Launch the access rule reads. */
export const LAUNCH_ACCESS_FIELDS = { launchedBy: 1, project: 1 } as const;

type LaunchRef = {
  launchedBy?: { _id?: string };
  project?: { _id?: string; createdBy?: { _id?: string } };
};

// A launch looks missing to everyone except the user who started it, admins
// and whoever may open its Project now (on the stored Project, not the
// launch's snapshot), directly or through a Deploy (ADR 0012). Without the
// Project only the launcher, its former owner and admins see it.
async function allowsLaunch(user: User, launch: LaunchRef) {
  if (launch.launchedBy?._id === user._id || isAdmin(user)) {
    return true;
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
    return !!user._id && launch.project?.createdBy?._id === user._id;
  }
  return await allowsProject(user, project, "view");
}

/**
 * Loads a Launch document for the intent, or throws NotFoundError when it is
 * missing or the user may not see it. Returns the access fields and `fields`
 * (every field for "all"), as stored; an anonymous user is refused as not
 * logged in.
 */
export async function loadLaunch<T extends object = LaunchRef>(
  user: User | undefined,
  _id: string,
  // every intent has the rule of `view` today
  _intent: LaunchIntent,
  fields: LoadFields = {}
): Promise<T & LaunchRef & { _id: string }> {
  checkLogged(user);
  const launch =
    fields === "all"
      ? await mongo.launches.findOne<T & LaunchRef & { _id: string }>({ _id })
      : await mongo.launches.findOne<T & LaunchRef & { _id: string }>(
          { _id },
          { projection: { ...fields, ...LAUNCH_ACCESS_FIELDS } }
        );
  if (!launch || !(await allowsLaunch(user, launch))) {
    throw new NotFoundError();
  }
  return launch;
}

// The Mongo filter for the launches a user sees in lists, the same rule as
// loading one: everything for admins, otherwise the ones they started, those
// of the Projects they may open and those of their own deleted Projects.
// Launches through a Deploy don't copy the Project owner yet (#393).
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
      { "project.createdBy._id": user._id },
      { "project._id": { $in: projects.map(({ _id }) => _id) } },
    ],
  };
}
