import api from "app/api";
import { toPlain } from "utils/transform";
import { listBatches } from "packages/batches/list-batches";
import { checkLogged, handle } from "utils/http";

api.get(
  "/api/batches",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    // admins see every batch, others only their own
    return toPlain(await listBatches(currentUser));
  })
);
