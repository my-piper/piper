import mongo from "app/mongo";
import { Team } from "models/team";
import { User } from "models/user";
import { toModels } from "utils/models";
import { isAdmin } from "utils/roles";
import { TEAM_NAME_COLLATION } from "./teams";

/** Admins see every Team, other users the Teams they are a member or viewer of. */
export async function listTeams(currentUser: User): Promise<Team[]> {
  const teams = await mongo.teams
    .find(
      isAdmin(currentUser)
        ? {}
        : { $or: [{ members: currentUser._id }, { viewers: currentUser._id }] },
      {
        collation: TEAM_NAME_COLLATION,
      }
    )
    .sort({ name: 1 })
    .toArray();
  return toModels(teams, Team);
}
