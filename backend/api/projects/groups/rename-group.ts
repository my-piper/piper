import api from "app/api";
import { toInstance, validate } from "core-kit/packages/transform";
import { renameGroup } from "packages/projects/rename-group";
import { checkLogged, handle } from "utils/http";
import { RenameGroup } from "../models/rename-group";

api.post(
  "/api/projects/groups/rename",
  handle(({ currentUser }) => async ({ body }) => {
    checkLogged(currentUser);

    const request = toInstance(body, RenameGroup);
    await validate(request);

    const { from, to } = request;
    return { renamed: await renameGroup(currentUser, { from, to }) };
  })
);
