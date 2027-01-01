import api from "app/api";
import { toPlain } from "utils/transform";
import { listGroupCounts } from "packages/projects/list-group-counts";
import { checkLogged, handle } from "utils/http";

api.get(
  "/api/projects/groups/counts",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    return toPlain(
      await listGroupCounts(currentUser, {
        archived: query.archived === "true",
      })
    );
  })
);
