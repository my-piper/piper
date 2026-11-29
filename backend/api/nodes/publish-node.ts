import api from "app/api";
import { toInstance, validate } from "core-kit/packages/transform";
import { Node } from "models/node";
import { publishNode } from "packages/nodes/publish-node";
import { checkEngineer, handle } from "utils/http";

api.post(
  "/api/nodes",
  handle(({ currentUser }) => async ({ body }) => {
    checkEngineer(currentUser);

    const node = toInstance(body, Node);
    await validate(node);

    await publishNode(node);
    return null;
  })
);
