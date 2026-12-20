import api from "app/api";
import { toPlain } from "utils/transform";
import { Team } from "models/team";
import { updateTeam } from "packages/teams/update-team";
import { cleanTeamName } from "packages/teams/teams";
import { checkAdmin, handle } from "utils/http";

// Changes the name, the members and/or the viewers; fields left out stay as
// they are.
api.patch(
  "/api/teams/:_id",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    checkAdmin(currentUser);

    const request = new Team();
    if (body?.name !== undefined) {
      request.name = cleanTeamName(body.name);
    }
    if (body?.members !== undefined) {
      request.members = body.members;
    }
    if (body?.viewers !== undefined) {
      request.viewers = body.viewers;
    }
    return toPlain(await updateTeam(_id, request));
  })
);
