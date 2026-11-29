import { queues } from "app/queues";
import * as packages from "packages/node-packages";

queues.packages.update.process(async ({ nodePackage }) => {
  await packages.publish({ kind: "update", nodePackage });
});
