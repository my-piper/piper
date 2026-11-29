import api from "app/api";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { NodePackage } from "models/node-package";
import { publish } from "packages/node-packages";
import { checkAdmin, handle } from "utils/http";

api.post(
  "/api/node-packages",
  handle(({ currentUser }) => async ({ body }) => {
    checkAdmin(currentUser);

    const { nodePackage } = await publish({
      kind: "add",
      nodePackage: toInstance(body, NodePackage),
    });
    return toPlain(nodePackage);
  })
);
