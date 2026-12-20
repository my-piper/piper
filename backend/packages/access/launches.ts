import mongo from "app/mongo";
import { ForbiddenError, NotFoundError } from "types/errors";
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
 * runs (`edit`: interrupt, heartbeat) or delete it (`remove`). A Child Launch
 * is also readable by whoever may read one of its ancestors (#753).
 */
export type LaunchIntent = "view" | "edit" | "remove";

/** The stored fields of a Launch the access rule reads. */
export const LAUNCH_ACCESS_FIELDS = {
  launchedBy: 1,
  project: 1,
  parent: 1,
} as const;

// the ancestors a Child Launch can have: MAX_CHILD_DEPTH in
// packages/launches/child-launches
const MAX_ANCESTORS = 3;

type LaunchRef = {
  launchedBy?: { _id?: string };
  project?: { _id?: string; createdBy?: { _id?: string } };
  parent?: string | null;
};

// A launch looks missing to everyone except the user who started it, admins
// and whoever may open its Project now (on the stored Project, not the
// launch's snapshot), directly or through a Deploy (ADR 0012). Acting on it
// or removing it needs the right to launch the Project, so a viewer of its
// Team only reads it (ADR 0030). Without the Project only the launcher, its
// former owner and admins see it.
async function allowsOwnLaunch(
  user: User,
  launch: LaunchRef,
  intent: LaunchIntent
) {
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
  return await allowsProject(
    user,
    project,
    intent === "view" ? "view" : "launch"
  );
}

// A Child Launch runs as its parent's launcher but belongs to its Deploy's
// Project, so whoever may read the parent, e.g. through a shared Project,
// would not see it: reading also follows the `parent` chain up (ADR 0001).
// Acting on it or removing it does not.
async function allowsLaunch(
  user: User,
  launch: LaunchRef,
  intent: LaunchIntent
) {
  if (await allowsOwnLaunch(user, launch, intent)) {
    return true;
  }
  if (intent !== "view") {
    return false;
  }
  let parent = launch.parent;
  for (let hop = 0; parent && hop < MAX_ANCESTORS; hop++) {
    const ancestor = await mongo.launches.findOne<LaunchRef>(
      { _id: parent },
      { projection: LAUNCH_ACCESS_FIELDS }
    );
    if (!ancestor) {
      return false;
    }
    if (await allowsOwnLaunch(user, ancestor, "view")) {
      return true;
    }
    parent = ancestor.parent;
  }
  return false;
}

/**
 * Loads a Launch document for the intent, or throws NotFoundError when it is
 * missing or the user may not see it, or ForbiddenError when the user may
 * only read it. Returns the access fields and `fields`
 * (every field for "all"), as stored; an anonymous user is refused as not
 * logged in.
 */
export async function loadLaunch<T extends object = LaunchRef>(
  user: User | undefined,
  _id: string,
  intent: LaunchIntent,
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
  if (!launch) {
    throw new NotFoundError();
  }
  if (!(await allowsLaunch(user, launch, intent))) {
    // a viewer of the Project's Team reads the launch but can't act on it
    if (intent !== "view" && (await allowsOwnLaunch(user, launch, "view"))) {
      throw new ForbiddenError("You can only view this launch");
    }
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
