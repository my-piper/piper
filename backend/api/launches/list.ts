import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { listLaunchesWithStatuses } from "packages/launches/list-launches";
import { checkLogged, handle } from "utils/http";
import { LaunchesFilter } from "./models/launches-filter";

// "<prefix>/<slug>" or "<slug>", as a Launch records its Deploy
function deployAddressOf(path: string) {
  const [prefix, slug] = path.includes("/") ? path.split("/") : [null, path];
  return { prefix, slug };
}

api.get(
  "/api/launches",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, LaunchesFilter);
    await validate(filter);

    const {
      project,
      deploy,
      parent,
      parentNode,
      status,
      failedNode,
      signature,
      kind,
      since,
      cursor,
      limit,
    } = filter;
    const listed = await listLaunchesWithStatuses(currentUser, {
      project,
      ...(deploy && {
        deploy: deployAddressOf(deploy),
        parent: parent ?? "any",
      }),
      ...(!deploy && { parent }),
      parentNode,
      status,
      failedNode,
      signature,
      kind,
      ...(since && { since: new Date(since) }),
      cursor,
      limit,
    });
    // each with its `status` and `activeUntil`, and `fromStart` once it
    // finished; no `pipeline` (PAGE_PROJECTION)
    return listed.map(({ launch, status, fromStart }) => ({
      ...toPlain(launch),
      ...toPlain(status),
      ...(fromStart !== undefined && { fromStart }),
    }));
  })
);
