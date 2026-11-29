import mongo from "app/mongo";
import { NotFoundError } from "core-kit/types/errors";
import { Team } from "models/team";
import { User } from "models/user";
import { toModel } from "utils/models";
import { isAdmin } from "utils/roles";

/** A Team looks missing to everyone except its members and admins. */
export async function getTeam(currentUser: User, _id: string): Promise<Team> {
  const team = toModel(await mongo.teams.findOne({ _id }), Team);
  if (!isAdmin(currentUser) && !team.members?.includes(currentUser._id)) {
    throw new NotFoundError();
  }

  return team;
}
