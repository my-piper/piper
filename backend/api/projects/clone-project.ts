import api from "app/api";
import { toPlain } from "utils/transform";
import { withAccess } from "packages/access/projects";
import { cloneProject } from "packages/projects/clone-project";
import { checkLogged, handle } from "utils/http";

api.post(
  "/api/projects/:_id/clone",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    checkLogged(currentUser);

    const { title, team } = body ?? {};
    const project = await cloneProject(currentUser, _id, { title, team });
    await withAccess(currentUser, [project]);
    const plain = toPlain(project);

    delete plain["pipeline"];
    delete plain["launchRequest"];
    delete plain["environment"];
    return plain;
  })
);
