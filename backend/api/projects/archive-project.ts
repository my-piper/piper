import api from "app/api";
import { toPlain } from "utils/transform";
import {
  archiveEffect,
  archiveProject,
  unarchiveProject,
} from "packages/projects/archive-project";
import { handle } from "utils/http";

// what archiving would switch off, to confirm it first
api.get(
  "/api/projects/:_id/archive",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    return await archiveEffect(currentUser, _id);
  })
);

api.put(
  "/api/projects/:_id/archive",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    return toPlain(await archiveProject(currentUser, _id));
  })
);

api.delete(
  "/api/projects/:_id/archive",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    await unarchiveProject(currentUser, _id);
    return null;
  })
);
