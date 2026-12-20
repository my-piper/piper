import mongo from "app/mongo";
import { DataError } from "types/errors";
import { ProjectTeam } from "models/project";
import { User } from "models/user";
import { isAdmin } from "utils/roles";

/**
 * The Team a project is assigned to, as stored: `null` clears it. The Team
 * must exist and have the user as a member, not only a viewer (ADR 0030);
 * admins may pick any Team.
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
