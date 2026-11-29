import api from "app/api";
import { deleteTeam } from "packages/teams/delete-team";
import { checkAdmin, handle } from "utils/http";

// The Team's Projects become personal again (ADR 0012).
api.delete(
  "/api/teams/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkAdmin(currentUser);

    await deleteTeam(_id);
    return null;
  })
);
