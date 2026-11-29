import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toPlain } from "core-kit/packages/transform";
import { Team } from "models/team";
import { TEAM_NAME_COLLATION } from "packages/teams/teams";
import { checkLogged, handle, isAdmin, toModels } from "utils/http";

// Admins see every Team, other users only the Teams they belong to.
api.get(
  "/api/teams",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    const teams = await mongo.teams
      .find(isAdmin(currentUser) ? {} : { members: currentUser._id }, {
        collation: TEAM_NAME_COLLATION,
      })
      .sort({ name: 1 })
      .toArray();
    return toPlain(toModels(teams, Team));
  })
);
