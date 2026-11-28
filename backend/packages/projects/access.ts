import mongo from "app/mongo";
import { DataError, NotFoundError } from "core-kit/types/errors";
import { ProjectTeam } from "models/project";
import { User } from "models/user";
import { isAdmin } from "utils/http";

/** The fields of a Project that its access rule reads; add it to projections. */
export const PROJECT_ACCESS_FIELDS = { createdBy: 1, team: 1 } as const;

export type ProjectRef = {
  createdBy?: { _id?: string };
  team?: { _id?: string } | null;
};

/** IDs of the Teams the user is a member of. */
export async function userTeamIds(user: User): Promise<string[]> {
  const teams = await mongo.teams
    .find({ members: user._id }, { projection: { _id: 1 } })
    .toArray();
  return teams.map(({ _id }) => _id);
}

// The Mongo filter for the projects a user may open: their own and those of
// their Teams. Every projects list, folder, tag and stats query shows only
// these, for admins too (ADR 0012). A dangling `team._id` matches no Team.
export async function accessibleProjects(user: User) {
  return {
    $or: [
      { "createdBy._id": user._id },
      { "team._id": { $in: await userTeamIds(user) } },
    ],
  };
}

function isOwner(user: User, project: ProjectRef) {
  return !!user._id && project.createdBy?._id === user._id;
}

async function isTeamMember(user: User, team: string | undefined) {
  if (!team) {
    return false;
  }
  const found = await mongo.teams.findOne(
    { _id: team, members: user._id },
    { projection: { _id: 1 } }
  );
  return !!found;
}

/** Owner, admin or a member of the project's (existing) Team (ADR 0012). */
export async function canAccessProject(user: User, project: ProjectRef) {
  return (
    isOwner(user, project) ||
    isAdmin(user) ||
    (await isTeamMember(user, project.team?._id))
  );
}

// A project looks missing to everyone except its owner, the members of its
// Team and admins.
export async function checkProjectAccess(user: User, project: ProjectRef) {
  if (!(await canAccessProject(user, project))) {
    throw new NotFoundError();
  }
}

// Deleting a project or changing its Team: only its owner and admins, so a
// member cannot take it away from the rest of the Team.
export function checkProjectOwner(user: User, project: ProjectRef) {
  if (!isOwner(user, project) && !isAdmin(user)) {
    throw new NotFoundError();
  }
}

/**
 * The Team a project is assigned to, as stored: `null` clears it. The Team
 * must exist and have the user as a member; admins may pick any Team.
 */
export async function cleanProjectTeam(
  user: User,
  team: { _id?: unknown } | null | undefined
): Promise<ProjectTeam | null> {
  if (team === null || team === undefined) {
    return null;
  }
  const { _id } = team;
  if (typeof _id !== "string" || _id.length === 0) {
    throw new DataError("Team must be an object with a team ID");
  }

  const found = await mongo.teams.findOne<{ members?: string[] }>(
    { _id },
    { projection: { _id: 1, members: 1 } }
  );
  if (!found) {
    throw new DataError("Unknown team");
  }
  if (!isAdmin(user) && !found.members?.includes(user._id)) {
    throw new DataError("You aren't a member of this team");
  }
  return new ProjectTeam({ _id });
}

/**
 * Puts each Team's current name on the projects for display; a project whose
 * Team no longer exists is shown without one, as personal.
 */
export async function withTeamNames<
  T extends { team?: { _id?: string; name?: string } | null },
>(projects: T[]): Promise<T[]> {
  const ids = [
    ...new Set(
      projects.map(({ team }) => team?._id).filter((id): id is string => !!id)
    ),
  ];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const teams = await mongo.teams
      .find<{
        _id: string;
        name: string;
      }>({ _id: { $in: ids } }, { projection: { _id: 1, name: 1 } })
      .toArray();
    for (const { _id, name } of teams) {
      names.set(_id, name);
    }
  }

  for (const project of projects) {
    const _id = project.team?._id;
    if (!_id) {
      continue;
    }
    if (names.has(_id)) {
      project.team = new ProjectTeam({ _id, name: names.get(_id) });
    } else {
      delete project.team;
    }
  }
  return projects;
}
