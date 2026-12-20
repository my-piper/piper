import mongo from "app/mongo";
import assign from "lodash/assign";
import { Team } from "models/team";
import { ConflictError } from "types/errors";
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
    let matchedCount: number;
    try {
      ({ matchedCount } = await mongo.teams.updateOne(
        { _id, ...unchangedOverlap(update) },
        { $set: update }
      ));
    } catch (e) {
      throw teamNameConflict(e);
    }
    if (matchedCount <= 0) {
      throw new ConflictError("The team changed meanwhile: reload it");
    }
  }

  return assign(team, update);
}

// When only one list is sent, the write also requires the stored other list
// to hold none of its users, so two concurrent updates can't put a user in
// both lists.
function unchangedOverlap({ members, viewers }: Partial<Team>) {
  if (members !== undefined && viewers === undefined) {
    return { viewers: { $nin: members } };
  }
  if (viewers !== undefined && members === undefined) {
    return { members: { $nin: viewers } };
  }
  return {};
}
