import api from "app/api";
import { NotFoundError } from "core-kit/types/errors";
import { checkDeploy } from "packages/access";
import * as deploys from "packages/deploy";
import { handle } from "utils/http";

const remove = handle(
  ({ currentUser }) =>
    async ({ params: { slug, prefix } }) => {
      // another user's Deploy looks missing before anything is touched
      await checkDeploy(currentUser, { prefix, slug }, "remove");

      if (!(await deploys.remove({ prefix, slug }))) {
        throw new NotFoundError();
      }
      return null;
    }
);

api.delete("/api/deploys/:slug", remove);
api.delete("/api/deploys/:prefix/:slug", remove);
