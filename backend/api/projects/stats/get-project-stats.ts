import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { getProjectStats } from "packages/projects/stats";
import { loadProject } from "packages/access";
import { checkLogged, handle } from "utils/http";
import { DEFAULT_PERIOD } from "./consts";
import { ProjectStatsFilter } from "./models";

api.get(
  "/api/projects/:_id/stats",
  handle(({ currentUser }) => async ({ params: { _id }, query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, ProjectStatsFilter);
    await validate(filter);

    const project = await loadProject(currentUser, _id, "view", {
      _id: 1,
      slaSeconds: 1,
    });

    return toPlain(
      await getProjectStats(project, filter.period ?? DEFAULT_PERIOD)
    );
  })
);
