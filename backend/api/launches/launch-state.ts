import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import * as launching from "packages/launches/launching";
import { handle } from "utils/http";
import { loadLaunch } from "packages/access";

api.get(
  "/api/launches/:id/state",
  handle(({ currentUser }) => async ({ params: { id } }) => {
    await loadLaunch(currentUser, id, "view");

    return toPlain(await launching.state(id));
  })
);
