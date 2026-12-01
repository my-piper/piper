import api from "app/api";
import { mapTo, toPlain } from "utils/transform";
import { renameUser } from "packages/users/rename-user";
import { checkLogged, handle } from "utils/http";
import { UpdateMeRequest } from "./models/update-me-request";

api.patch(
  "/api/me",
  handle(({ currentUser }) => async ({ body }) => {
    checkLogged(currentUser);

    const { name } = mapTo(body, UpdateMeRequest);
    return toPlain(await renameUser(currentUser._id, name));
  })
);
