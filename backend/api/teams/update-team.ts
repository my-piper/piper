import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toPlain } from "core-kit/packages/transform";
import assign from "lodash/assign";
import { Team } from "models/team";
import {
  cleanTeamMembers,
  cleanTeamName,
  teamNameConflict,
} from "packages/teams/teams";
import { checkAdmin, handle, toModel } from "utils/http";

// Changes the name and/or the members; fields left out stay as they are.
api.patch(
  "/api/teams/:_id",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    checkAdmin(currentUser);

    const update: Partial<Team> = {};
    if (body?.name !== undefined) {
      update.name = cleanTeamName(body.name);
    }
    if (body?.members !== undefined) {
      update.members = await cleanTeamMembers(body.members);
    }

    const team = toModel(await mongo.teams.findOne({ _id }), Team);
    if (Object.keys(update).length > 0) {
      try {
        await mongo.teams.updateOne({ _id }, { $set: update });
      } catch (e) {
        throw teamNameConflict(e);
      }
    }

    return toPlain(assign(team, update));
  })
);
