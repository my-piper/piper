import api from "app/api";
import { toPlain } from "utils/transform";
import { launchProject } from "packages/launches/origins";
import { handle } from "utils/http";

api.post(
  "/api/projects/:_id/launch",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    const launch = await launchProject(currentUser, _id, body);
    const plain = toPlain(launch);
    delete plain["pipeline"];
    return plain;
  })
);
