import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { listTeams } from "packages/teams/list-teams";
import { checkLogged, handle } from "utils/http";

// Admins see every Team, other users only the Teams they belong to.
api.get(
  "/api/teams",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    return toPlain(await listTeams(currentUser));
  })
);
