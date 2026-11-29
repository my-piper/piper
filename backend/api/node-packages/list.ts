import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { listNodePackages } from "packages/node-packages/list-node-packages";
import { checkAdmin, handle } from "utils/http";

api.get(
  "/api/node-packages",
  handle(({ currentUser }) => async () => {
    checkAdmin(currentUser);
    return toPlain(await listNodePackages());
  })
);
