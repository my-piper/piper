import api from "app/api";
import { listAvailableTags } from "packages/projects/list-available-tags";
import { checkLogged, handle } from "utils/http";

api.get(
  "/api/projects/tags/available",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    return await listAvailableTags(currentUser, {
      archived: query.archived === "true",
    });
  })
);
