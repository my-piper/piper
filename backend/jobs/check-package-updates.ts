import { CheckPackageUpdatesJob } from "models/jobs/check-package-updates";
import * as packages from "packages/node-packages";

export function checkPackageUpdates({ nodePackage }: CheckPackageUpdatesJob) {
  return packages.checkUpdates(nodePackage);
}
