import api from "app/api";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { NodePackage } from "models/node-package";
import { publish } from "packages/node-packages";
import { checkAdmin, handle } from "utils/http";

// An edit is a publish of the package's description: it needs a greater
// version like any other (ADR 0003) and keeps the package's Nodes.
api.post(
  "/api/node-packages/:_id",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    checkAdmin(currentUser);

    const { nodePackage } = await publish({
      kind: "edit",
      _id,
      nodePackage: toInstance(body, NodePackage),
    });
    return toPlain(nodePackage);
  })
);
