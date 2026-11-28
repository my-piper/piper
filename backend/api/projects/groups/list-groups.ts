import api from "app/api";
import mongo from "app/mongo";
import { accessibleProjects } from "packages/projects/access";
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
