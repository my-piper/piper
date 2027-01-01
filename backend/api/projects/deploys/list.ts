import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { listProjectDeploys } from "packages/deploy";
import { handle } from "utils/http";
import { DeploysFilter } from "./models/deploys-filter";

// "<prefix>/<slug>" or "<slug>", as the filter takes an address
function addressOf(path: string) {
  const [prefix, slug] = path.includes("/") ? path.split("/") : [null, path];
  return { prefix, slug };
}

// a page of the Project's Deploy versions, newest first (ADR 0023)
api.get(
  "/api/projects/:project/deploys",
  handle(({ currentUser }) => async ({ params: { project }, query }) => {
    const filter = toInstance(query, DeploysFilter);
    await validate(filter);

    const { deploy, cursor, limit } = filter;
    const deploys = await listProjectDeploys(currentUser, project, {
      ...(deploy && { address: addressOf(deploy) }),
      cursor,
      limit,
    });
    return deploys.map((version) => toPlain(version));
  })
);
