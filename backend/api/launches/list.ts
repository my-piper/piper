import api from "app/api";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { listLaunches } from "packages/launches/list-launches";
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

    const { project, deploy, parent, parentNode, cursor } = filter;
    const launches = await listLaunches(currentUser, {
      project,
      ...(deploy && {
        deploy: deployAddressOf(deploy),
        parent: parent ?? "any",
      }),
      ...(!deploy && { parent }),
      parentNode,
      cursor,
    });
    return launches.map((launch) => toPlain(launch));
  })
);
