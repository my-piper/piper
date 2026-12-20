import mongo from "app/mongo";
import assign from "lodash/assign";
import { Team } from "models/team";
import { toModel } from "utils/models";
import {
  checkMembersAndViewers,
  cleanTeamMembers,
  teamNameConflict,
} from "./teams";

/**
 * Changes the name (cleaned with `cleanTeamName`), the members and/or the
 * viewers of a Team; fields left out stay as they are. No user may end up
 * both a member and a viewer.
 */
export async function updateTeam(
  _id: string,
  { name, members, viewers }: Team
): Promise<Team> {
  const update: Partial<Team> = {};
  if (name !== undefined) {
    update.name = name;
  }
  if (members !== undefined) {
    update.members = await cleanTeamMembers(members);
  }
  if (viewers !== undefined) {
    update.viewers = await cleanTeamMembers(viewers, "viewers");
  }

  const team = toModel(await mongo.teams.findOne({ _id }), Team);
  if (update.members !== undefined || update.viewers !== undefined) {
    checkMembersAndViewers(
      update.members ?? team.members ?? [],
      update.viewers ?? team.viewers ?? []
    );
  }
  if (Object.keys(update).length > 0) {
    try {
      await mongo.teams.updateOne({ _id }, { $set: update });
    } catch (e) {
      throw teamNameConflict(e);
    }
  }

  return assign(team, update);
}
