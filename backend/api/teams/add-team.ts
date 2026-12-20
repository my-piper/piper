import api from "app/api";
import { toPlain } from "utils/transform";
import { Team } from "models/team";
import { addTeam } from "packages/teams/add-team";
import { cleanTeamName } from "packages/teams/teams";
import { checkAdmin, handle } from "utils/http";

api.post(
  "/api/teams",
  handle(({ currentUser }) => async ({ body }) => {
    checkAdmin(currentUser);

    const request = new Team({
      name: cleanTeamName(body?.name),
      members: body?.members,
      viewers: body?.viewers,
    });
    return toPlain(await addTeam(currentUser, request));
  })
);
