import api from "app/api";
import { toPlain } from "utils/transform";
import { getPackagesUpdateState } from "packages/node-packages/packages-update-state";
import { checkAdmin, handle } from "utils/http";

api.get(
  "/api/node-packages/updates/state",
  handle(({ currentUser }) => async () => {
    checkAdmin(currentUser);

    return toPlain(await getPackagesUpdateState());
  })
);
