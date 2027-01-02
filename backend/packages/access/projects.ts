import mongo from "app/mongo";
import { toInstance } from "utils/transform";
import { ForbiddenError, NotFoundError } from "types/errors";
import { Project, ProjectAccess } from "models/project";
import { User } from "models/user";
import { checkLogged, isAdmin } from "utils/roles";

/**
 * What a user wants to do with a Project. The owner, the members of its Team
 * and admins may view, edit, launch and deploy it; the viewers of its Team
 * only `view` it (ADR 0030); only the owner and admins
 * may move it to another Team (`transfer`) or delete it (`remove`), so a member
 * cannot take it away from the rest of the Team (ADR 0008, ADR 0012). On a
 * locked Project only admins may deploy or delete it (ADR 0019) or change its
 * Test Cases (`editTests`, ADR 0041) or its SLA (`editSla`, #1180), but whoever may deploy it may still prepare a Deploy Draft (`draft`, ADR 0021) and
 * delete the Deploy versions that aren't current (`undeploy`, ADR 0023).
 * Whoever may deploy it archives and unarchives it (`archive`, ADR 0042), on
 * a locked Project only admins.
 */
export type ProjectIntent =
  | "view"
  | "edit"
  | "editTests"
  | "editSla"
  | "launch"
  | "draft"
  | "deploy"
  | "undeploy"
  | "archive"
  | "transfer"
  | "remove";

const OWNER_ONLY: ReadonlySet<ProjectIntent> = new Set(["transfer", "remove"]);

const LOCKED_DEPLOYS =
  "This project is locked: only an admin can deploy it, delete its live deploys or delete the project";

/** The intents only admins have on a locked Project, with the refusal of each. */
const ADMIN_ONLY_WHEN_LOCKED: ReadonlyMap<ProjectIntent, string> = new Map([
  ["deploy", LOCKED_DEPLOYS],
  ["remove", LOCKED_DEPLOYS],
  ["editTests", "This project is locked: only an admin can change its tests"],
  ["editSla", "This project is locked: only an admin can change its SLA"],
  [
    "archive",
    "This project is locked: only an admin can archive or unarchive it",
  ],
]);

const ARCHIVED_DEPLOYS =
  "This project is archived: unarchive it to deploy it or publish a draft";

/** The fields of a Project that its access rule reads; add it to projections. */
export const PROJECT_ACCESS_FIELDS = {
  createdBy: 1,
  team: 1,
  lock: 1,
  archive: 1,
} as const;

/** The stored fields of a Project the access rule reads. */
export type ProjectRef = {
  createdBy?: { _id?: string };
  team?: { _id?: string } | null;
  lock?: object | null;
  archive?: object | null;
};

/** Which fields of a document a load returns besides the access fields. */
export type LoadFields = Record<string, 1> | "all";

/** The intents a viewer of a Project's Team has (ADR 0030). */
const VIEWER_INTENTS: ReadonlySet<ProjectIntent> = new Set(["view"]);

/**
 * IDs of the Teams the user is a member of, and with `viewer` also those
 * the user views.
 */
export async function userTeamIds(
  user: User,
  { viewer = false }: { viewer?: boolean } = {}
): Promise<string[]> {
  const teams = await mongo.teams
    .find(
      viewer
        ? { $or: [{ members: user._id }, { viewers: user._id }] }
        : { members: user._id },
      { projection: { _id: 1 } }
    )
    .toArray();
  return teams.map(({ _id }) => _id);
}

// The Mongo filter for the projects a user may open: their own and those of
// their Teams, as a member or a viewer. Every projects list, folder, tag and
// stats query shows only these, for admins too (ADR 0012, ADR 0030). With
// `edit` only those the user may change: their own and those of the Teams
// they are a member of. A dangling `team._id` matches no Team.
export async function accessibleProjects(
  user: User,
  { edit = false }: { edit?: boolean } = {}
) {
  return {
    $or: [
      { "createdBy._id": user._id },
      { "team._id": { $in: await userTeamIds(user, { viewer: !edit }) } },
    ],
  };
}

function isOwner(user: User, project: ProjectRef) {
  return !!user._id && project.createdBy?._id === user._id;
}

async function isInTeam(
  user: User,
  team: string | undefined,
  role: "members" | "viewers"
) {
  if (!team) {
    return false;
  }
  const found = await mongo.teams.findOne(
    { _id: team, [role]: user._id },
    { projection: { _id: 1 } }
  );
  return !!found;
}

/** What a user is to a Project; null for a stranger. An admin comes first. */
type ProjectRole = "admin" | "owner" | "member" | "viewer" | null;

/** Whether the role may do `intent`, whatever the lock says. */
function roleAllows(role: ProjectRole, intent: ProjectIntent): boolean {
  switch (role) {
    case "admin":
    case "owner":
      return true;
    case "member":
      return !OWNER_ONLY.has(intent);
    case "viewer":
      return VIEWER_INTENTS.has(intent);
    default:
      return false;
  }
}

/** Why the Project's lock refuses the role `intent`, or undefined. */
function lockRefusal(
  role: ProjectRole,
  project: ProjectRef,
  intent: ProjectIntent
): string | undefined {
  return project.lock && role !== "admin"
    ? ADMIN_ONLY_WHEN_LOCKED.get(intent)
    : undefined;
}

/** What the user is to the Project without asking its Team, else null. */
function ownRole(user: User, project: ProjectRef): ProjectRole {
  return isAdmin(user) ? "admin" : isOwner(user, project) ? "owner" : null;
}

async function roleIn(user: User, project: ProjectRef): Promise<ProjectRole> {
  const own = ownRole(user, project);
  if (own) {
    return own;
  }
  const team = project.team?._id;
  if (await isInTeam(user, team, "members")) {
    return "member";
  }
  return (await isInTeam(user, team, "viewers")) ? "viewer" : null;
}

/** Whether the user may do `intent` with an already loaded Project. */
export async function allowsProject(
  user: User,
  project: ProjectRef,
  intent: ProjectIntent
) {
  return roleAllows(await roleIn(user, project), intent);
}

/** Throws a ForbiddenError when the Project is locked and the user no admin. */
export function checkUnlocked(
  user: User,
  project: ProjectRef,
  message = LOCKED_DEPLOYS
) {
  if (project.lock && !isAdmin(user)) {
    throw new ForbiddenError(message);
  }
}

/**
 * Throws a ForbiddenError when the Project is archived: nothing of it goes
 * live until it is unarchived, for admins too (ADR 0042).
 */
export function checkUnarchived(project: ProjectRef) {
  if (project.archive) {
    throw new ForbiddenError(ARCHIVED_DEPLOYS);
  }
}

// A Project the user may not open looks missing, and so does one only its
// owner may use for the intent; one a viewer of its Team may open but not use
// for the intent refuses it (ADR 0030); a
// locked one the user may otherwise use refuses a deploy, a delete or a change
// of its tests by a non-admin.
export async function checkProject(
  user: User,
  project: ProjectRef,
  intent: ProjectIntent
) {
  const role = await roleIn(user, project);
  if (!roleAllows(role, intent)) {
    if (!OWNER_ONLY.has(intent) && roleAllows(role, "view")) {
      throw new ForbiddenError("You can only view this project");
    }
    throw new NotFoundError();
  }
  const refusal = lockRefusal(role, project, intent);
  if (refusal) {
    throw new ForbiddenError(refusal);
  }
}

/**
 * Loads a Project for the intent, or throws NotFoundError when it is missing
 * or the user may not use it so. Returns the access fields and `fields`
 * (every field for "all"); an anonymous user is refused as not logged in.
 */
export async function loadProject(
  user: User | undefined,
  _id: string,
  intent: ProjectIntent,
  fields: LoadFields = {}
): Promise<Project> {
  checkLogged(user);
  const stored =
    fields === "all"
      ? await mongo.projects.findOne({ _id })
      : await mongo.projects.findOne(
          { _id },
          { projection: { ...fields, ...PROJECT_ACCESS_FIELDS } }
        );
  if (!stored) {
    throw new NotFoundError();
  }
  const project = toInstance(stored, Project);
  await checkProject(user, project, intent);
  return project;
}

/** Which of the Projects the user may use for the intent; missing ones are left out. */
export async function allowedProjects(
  user: User,
  ids: string[],
  intent: ProjectIntent
): Promise<Set<string>> {
  if (ids.length === 0) {
    return new Set();
  }
  const stored = await mongo.projects
    .find({ _id: { $in: ids } }, { projection: PROJECT_ACCESS_FIELDS })
    .toArray();
  const allowed = new Set<string>();
  for (const project of stored) {
    if (await allowsProject(user, project as ProjectRef, intent)) {
      allowed.add(project._id as string);
    }
  }
  return allowed;
}

/** The intents the client gets a flag for, under the same names. */
const FLAGS = [
  "edit",
  "editTests",
  "editSla",
  "launch",
  "draft",
  "deploy",
  "undeploy",
  "transfer",
  "remove",
  "archive",
] as const satisfies readonly ProjectIntent[];

/**
 * What the user may do with each of the Projects they may open, for the
 * client to show only the controls that work (ADR 0030, ADR 0039): a flag per
 * intent, by the rule `checkProject` enforces, and `locked` when the lock
 * alone refuses one of them. One Team lookup for all of the Projects; who is
 * no member of a Team is taken for its viewer.
 */
export async function projectsAccess(
  user: User,
  projects: ProjectRef[]
): Promise<ProjectAccess[]> {
  const memberOf = new Set(
    projects.every((project) => ownRole(user, project))
      ? []
      : await userTeamIds(user)
  );
  return projects.map((project) => {
    const role =
      ownRole(user, project) ??
      (memberOf.has(project.team?._id) ? "member" : "viewer");
    const permitted = FLAGS.filter((intent) => roleAllows(role, intent));
    const allowed = permitted.filter(
      (intent) => !lockRefusal(role, project, intent)
    );
    return new ProjectAccess({
      ...(Object.fromEntries(
        FLAGS.map((intent) => [intent, allowed.includes(intent)])
      ) as Record<(typeof FLAGS)[number], boolean>),
      locked: allowed.length < permitted.length,
    });
  });
}

/** Sets `access` on each Project for the user (`projectsAccess`). */
export async function withAccess<T extends Project>(
  user: User,
  projects: T[]
): Promise<T[]> {
  const access = await projectsAccess(user, projects);
  projects.forEach((project, i) => (project.access = access[i]));
  return projects;
}
