import api from "app/api";
import { toInstance, toPlain } from "utils/transform";
import { Project } from "models/project";
import { withAccess } from "packages/access/projects";
import { addProject } from "packages/projects/add-project";
import { checkLogged, handle } from "utils/http";

api.post(
  "/api/projects",
  handle(({ currentUser }) => async ({ body }) => {
    checkLogged(currentUser);

    const request = toInstance(body, Project);
    const project = await addProject(currentUser, request);
    await withAccess(currentUser, [project]);
    const plain = toPlain(project);

    delete plain["pipeline"];
    delete plain["launchRequest"];
    return plain;
  })
);
