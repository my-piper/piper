import api from "app/api";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { exportProjects } from "packages/projects/export-projects";
import { checkLogged, handle } from "utils/http";
import { createLogger } from "utils/logger";
import { toInstance, validate } from "utils/transform";
import { ProjectsFilter } from "./models/projects-filter";

const logger = createLogger("projects-export");

// registered before `/api/projects/:_id`, which would take "export" for an ID
api.get(
  "/api/projects/export",
  handle(({ currentUser }) => async ({ query }, res) => {
    checkLogged(currentUser);

    const filter = toInstance(query, ProjectsFilter);
    await validate(filter);

    const { tags, group, ungrouped, search, team, archived } = filter;
    const { fileName, chunks } = await exportProjects(currentUser, {
      tags,
      group,
      ungrouped,
      search,
      team,
      archived,
    });

    res.attachment(fileName);
    res.type("application/zip");
    try {
      await pipeline(Readable.from(chunks), res);
    } catch (e) {
      // the status is sent with the first bytes: a broken zip is all that is left
      logger.error(e);
      res.destroy();
    }
    return undefined;
  })
);
