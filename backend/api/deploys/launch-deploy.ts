import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { Launch } from "models/launch";
import { loadDeploy } from "packages/access";
import * as deploys from "packages/deploy";
import { handle } from "utils/http";

// The body may set the launch's `inputs` and `comment`; the rest of the
// launch request is the Deploy's own.
const launch = handle(
  ({ currentUser }) =>
    async ({ params: { slug, prefix }, body, ip }) => {
      const deploy = await loadDeploy(currentUser, { prefix, slug }, "launch");

      const { inputs, comment } = body ?? {};
      const { _id, url } = await deploys.launch(
        deploy,
        { inputs },
        currentUser,
        {
          comment: comment || `API call from ${ip}`,
          via: "api",
          notify: false,
        }
      );
      return toPlain(new Launch({ _id, url }));
    }
);

api.post("/api/:slug/launch", launch);
api.post("/api/:prefix/:slug/launch", launch);
