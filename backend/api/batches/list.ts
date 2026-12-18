import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { listBatches } from "packages/batches/list-batches";
import { checkLogged, handle } from "utils/http";
import { BatchesFilter } from "./models/batches-filter";

api.get(
  "/api/batches",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, BatchesFilter);
    await validate(filter);

    // admins see every batch, others only their own; a page, newest first
    const { cursor, limit } = filter;
    return toPlain(await listBatches(currentUser, { cursor, limit }));
  })
);
