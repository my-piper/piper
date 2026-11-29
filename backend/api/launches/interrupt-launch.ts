import api from "app/api";
import { NotFoundError } from "core-kit/types/errors";
import { interrupt } from "packages/launches/launching";
import { liveState } from "packages/launches/live-state";
import { handle } from "utils/http";
import { loadLaunch } from "packages/access";

api.post(
  "/api/launches/:id/interrupt",
  handle(({ currentUser }) => async ({ params: { id } }) => {
    await loadLaunch(currentUser, id, "edit");

    if (!(await liveState.exists(id))) {
      throw new NotFoundError();
    }

    await interrupt(id);
    return null;
  })
);
