import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { loadDeploy } from "packages/access";
import { handle } from "utils/http";

const get = handle(
  ({ currentUser }) =>
    async ({ params: { slug, prefix } }) =>
      toPlain(await loadDeploy(currentUser, { prefix, slug }, "view"))
);

api.get("/api/:slug", get);
api.get("/api/:prefix/:slug", get);
