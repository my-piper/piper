import { UpdatePackageJob } from "models/jobs/update-package";
import * as packages from "packages/node-packages";

export async function updatePackage({ nodePackage }: UpdatePackageJob) {
  await packages.publish({ kind: "update", nodePackage });
}
