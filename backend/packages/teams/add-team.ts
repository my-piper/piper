import mongo from "app/mongo";
import { toPlain } from "utils/transform";
import { Team } from "models/team";
import { User } from "models/user";
import { sid } from "utils/string";
import {
  checkMembersAndViewers,
  cleanTeamMembers,
  teamNameConflict,
} from "./teams";

/**
 * Creates a Team with a cleaned name (`cleanTeamName`); its name must be free
 * and its members and viewers existing users, none in both lists.
 */
export async function addTeam(
  currentUser: User,
  { name, members, viewers }: Team
): Promise<Team> {
  const cleanMembers = await cleanTeamMembers(members ?? []);
  const cleanViewers = await cleanTeamMembers(viewers ?? [], "viewers");
  checkMembersAndViewers(cleanMembers, cleanViewers);
  const team = new Team({
    _id: sid(),
    name,
    members: cleanMembers,
    viewers: cleanViewers,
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
