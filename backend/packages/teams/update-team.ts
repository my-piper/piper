import mongo from "app/mongo";
import assign from "lodash/assign";
import { Team } from "models/team";
import { toModel } from "utils/models";
import { cleanTeamMembers, teamNameConflict } from "./teams";

/**
 * Changes the name (cleaned with `cleanTeamName`) and/or the members of a
 * Team; fields left out stay as they are.
 */
export async function updateTeam(
  _id: string,
  { name, members }: Team
): Promise<Team> {
  const update: Partial<Team> = {};
  if (name !== undefined) {
    update.name = name;
  }
  if (members !== undefined) {
    update.members = await cleanTeamMembers(members);
  }

  const team = toModel(await mongo.teams.findOne({ _id }), Team);
  if (Object.keys(update).length > 0) {
    try {
      await mongo.teams.updateOne({ _id }, { $set: update });
    } catch (e) {
      throw teamNameConflict(e);
    }
  }

  return assign(team, update);
}
