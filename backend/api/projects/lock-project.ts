import api from "app/api";
import { toPlain } from "utils/transform";
import { lockProject, unlockProject } from "packages/projects/lock-project";
import { handle } from "utils/http";

api.put(
  "/api/projects/:_id/lock",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    return toPlain(await lockProject(currentUser, _id));
  })
);

api.delete(
  "/api/projects/:_id/lock",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    await unlockProject(currentUser, _id);
    return null;
  })
);
