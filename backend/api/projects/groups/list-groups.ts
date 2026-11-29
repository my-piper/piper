import api from "app/api";
import { listGroups } from "packages/projects/list-groups";
import { checkLogged, handle } from "utils/http";

api.get(
  "/api/projects/groups",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    return await listGroups(currentUser);
  })
);
