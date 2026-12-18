import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { listArtefacts } from "packages/artefacts/list-artefacts";
import { checkLogged, handle } from "utils/http";
import { ArtefactsFilter } from "./model/artefacts-filter";

api.get(
  "/api/artefacts",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, ArtefactsFilter);
    await validate(filter);

    const { type, project, launch, node, cursor, limit } = filter;
    const artefacts = await listArtefacts(currentUser, {
      type,
      project,
      launch,
      node,
      cursor,
      limit,
    });
    return artefacts.map((artefact) => toPlain(artefact));
  })
);
