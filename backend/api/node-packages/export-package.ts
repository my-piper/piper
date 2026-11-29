import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { exportNodePackage } from "packages/node-packages/export-node-package";
import { handle } from "utils/http";
import * as YAML from "yaml";

api.get(
  "/api/node-packages/:_id/export",
  handle(({ currentUser }) => async ({ params: { _id } }, resp) => {
    const nodePackage = await exportNodePackage(currentUser, _id);

    resp.setHeader("Content-Type", "text/yaml; charset=utf-8");
    return YAML.stringify(toPlain(nodePackage));
  })
);
