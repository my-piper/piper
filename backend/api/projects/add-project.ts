import api from "app/api";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { Project } from "models/project";
import { addProject } from "packages/projects/add-project";
import { checkLogged, handle } from "utils/http";

api.post(
  "/api/projects",
  handle(({ currentUser }) => async ({ body }) => {
    checkLogged(currentUser);

    const request = toInstance(body, Project);
    const plain = toPlain(await addProject(currentUser, request));

    delete plain["pipeline"];
    delete plain["launchRequest"];
    return plain;
  })
);
