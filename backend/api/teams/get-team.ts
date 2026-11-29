import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { getTeam } from "packages/teams/get-team";
import { checkLogged, handle } from "utils/http";

// A Team looks missing to everyone except its members and admins.
api.get(
  "/api/teams/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);

    return toPlain(await getTeam(currentUser, _id));
  })
);
