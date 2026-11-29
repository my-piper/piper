import api from "app/api";
import { toInstance, validate } from "core-kit/packages/transform";
import { listArtefacts } from "packages/artefacts/list-artefacts";
import { checkLogged, handle } from "utils/http";
import { ArtefactsFilter } from "./model/artefacts-filter";

api.get(
  "/api/artefacts",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, ArtefactsFilter);
    await validate(filter);

    const { type, project, launch, node, cursor } = filter;
    // sent as JSON: the stored `data` does not pass toPlain (see listArtefacts)
    return await listArtefacts(currentUser, {
      type,
      project,
      launch,
      node,
      cursor,
    });
  })
);
