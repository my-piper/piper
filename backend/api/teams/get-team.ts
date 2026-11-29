import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toPlain } from "core-kit/packages/transform";
import { NotFoundError } from "core-kit/types/errors";
import { Team } from "models/team";
import { checkLogged, handle, isAdmin, toModel } from "utils/http";

// A Team looks missing to everyone except its members and admins.
api.get(
  "/api/teams/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);

    const team = toModel(await mongo.teams.findOne({ _id }), Team);
    if (!isAdmin(currentUser) && !team.members?.includes(currentUser._id)) {
      throw new NotFoundError();
    }

    return toPlain(team);
  })
);
