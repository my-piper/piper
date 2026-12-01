import api from "app/api";
import { toPlain } from "utils/transform";
import { cloneProject } from "packages/projects/clone-project";
import { checkLogged, handle } from "utils/http";

api.post(
  "/api/projects/:_id/clone",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    checkLogged(currentUser);

    const { title, team } = body ?? {};
    const plain = toPlain(
      await cloneProject(currentUser, _id, { title, team })
    );

    delete plain["pipeline"];
    delete plain["launchRequest"];
    delete plain["environment"];
    return plain;
  })
);
