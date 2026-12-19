import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { listErrorGroups } from "packages/launches/error-groups";
import { checkLogged, handle } from "utils/http";
import { ProjectErrorsFilter } from "./models/project-errors-filter";

// the Project's Error Groups (#994): an aggregate, answered as one object
// (ADR 0028 addendum)
api.get(
  "/api/projects/:_id/errors",
  handle(({ currentUser }) => async ({ params: { _id }, query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, ProjectErrorsFilter);
    await validate(filter);

    const { period = "24h", origin = "all" } = filter;
    return toPlain(await listErrorGroups(currentUser, _id, { period, origin }));
  })
);
