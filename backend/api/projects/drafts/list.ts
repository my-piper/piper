import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { listAllDrafts, listProjectDrafts } from "packages/deploy/drafts";
import { handle } from "utils/http";
import { DraftsFilter } from "./models/drafts-filter";

// a page of the Drafts awaiting publish across every Project, for admins
// (ADR 0028)
api.get(
  "/api/projects/drafts",
  handle(({ currentUser }) => async ({ query }) => {
    const filter = toInstance(query, DraftsFilter);
    await validate(filter);

    const { cursor, limit } = filter;
    return toPlain(await listAllDrafts(currentUser, { cursor, limit }));
  })
);

// every Draft of the Project, unpaged
api.get(
  "/api/projects/:project/drafts",
  handle(({ currentUser }) => async ({ params: { project } }) => {
    return toPlain(await listProjectDrafts(currentUser, project));
  })
);
