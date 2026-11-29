import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { accessibleProjects } from "packages/access";
import { checkLogged, handle } from "utils/http";

api.get(
  "/api/projects/groups",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    const groups = await mongo.projects.distinct(
      "group",
      await accessibleProjects(currentUser)
    );

    return (groups as string[]).filter((g) => !!g).sort();
  })
);
