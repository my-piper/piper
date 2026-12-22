import api from "app/api";
import { toPlain } from "utils/transform";
import { getProjectSuggestions } from "packages/projects/suggestions";
import { checkLogged, handle } from "utils/http";

// better execution types for the Project's Nodes (#1073): an aggregate,
// answered as one object (ADR 0028 addendum)
api.get(
  "/api/projects/:_id/suggestions",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);

    return toPlain(await getProjectSuggestions(currentUser, _id));
  })
);
