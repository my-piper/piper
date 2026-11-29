import mongo from "app/mongo";
import { toPlain } from "core-kit/packages/transform";
import { Team } from "models/team";
import { User } from "models/user";
import { sid } from "utils/string";
import { cleanTeamMembers, teamNameConflict } from "./teams";

/**
 * Creates a Team with a cleaned name (`cleanTeamName`); its name must be free
 * and its members existing users.
 */
export async function addTeam(
  currentUser: User,
  { name, members }: Team
): Promise<Team> {
  const team = new Team({
    _id: sid(),
    name,
    members: await cleanTeamMembers(members ?? []),
    createdAt: new Date(),
    createdBy: new User({ _id: currentUser._id }),
  });
  try {
    await mongo.teams.insertOne(toPlain(team) as { _id: string });
  } catch (e) {
    throw teamNameConflict(e);
  }

  return team;
}
