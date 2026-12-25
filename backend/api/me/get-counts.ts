import api from "app/api";
import { toPlain } from "utils/transform";
import { getMenuCounts } from "packages/users/get-menu-counts";
import { handle } from "utils/http";

api.get(
  "/api/me/counts",
  handle(({ currentUser }) => async () => {
    return toPlain(await getMenuCounts(currentUser));
  })
);
