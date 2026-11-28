import api from "app/api";
import mongo from "app/mongo";
import { accessibleProjects } from "packages/projects/access";
import { checkLogged, handle } from "utils/http";

api.get(
  "/api/projects/tags/available",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    const tags = await mongo.projects.distinct(
      "tags",
      await accessibleProjects(currentUser)
    );

    return (tags as string[]).filter((t) => !!t).sort();
  })
);
