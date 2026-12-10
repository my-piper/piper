import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { listTagColors, setTagColor } from "packages/projects/tag-colors";
import { checkEditor, checkLogged, handle } from "utils/http";
import { SetTagColor } from "../models/set-tag-color";

api.get(
  "/api/projects/tags/colors",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    return toPlain(await listTagColors(currentUser));
  })
);

api.put(
  "/api/projects/tags/colors",
  handle(({ currentUser }) => async ({ body }) => {
    checkEditor(currentUser);

    const request = toInstance(body, SetTagColor);
    await validate(request);

    const { tag, color } = request;
    return toPlain(await setTagColor(currentUser, { tag, color }));
  })
);
