import api from "app/api";
import { importSource, publish } from "packages/node-packages";
import { checkAdmin, handle } from "utils/http";

api.post(
  "/api/node-packages/actions/import-package",
  handle(({ currentUser }) => async ({ body: { yaml } }) => {
    checkAdmin(currentUser);

    await publish(importSource(yaml));

    return null;
  })
);
