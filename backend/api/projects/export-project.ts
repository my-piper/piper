import api from "app/api";
import { exportProject } from "packages/projects/export-projects";
import { checkLogged, handle } from "utils/http";

api.get(
  "/api/projects/:_id/export",
  handle(({ currentUser }) => async ({ params: { _id } }, res) => {
    checkLogged(currentUser);

    const { fileName, text } = await exportProject(currentUser, _id);
    res.attachment(fileName);
    res.type("text/yaml; charset=utf-8");
    return text;
  })
);
