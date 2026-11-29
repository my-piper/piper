import mongo from "app/mongo";
import axios from "axios";
import { PACKAGES_UPDATES, PACKAGES_UPDATES_TIMEOUT } from "consts/packages";
import { createLogger } from "core-kit/packages/logger";
import redis from "core-kit/packages/redis";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import assign from "lodash/assign";
import { NodePackage, NodePackageUpdates } from "models/node-package";
import { toModel } from "utils/models";
import { validatePackage } from "./catalog";
import * as YAML from "yaml";

// One line for the packages page: the gate's message and its details.
function describeError(e: unknown): string {
  if (
    e instanceof DataError &&
    Array.isArray(e.details) &&
    e.details.length > 0
  ) {
    return `${e.message}: ${e.details.join("; ")}`;
  }
  return (e as Error)?.message || String(e);
}

export async function checkUpdates(_id: string) {
  const logger = createLogger("check-package-updates", {
    package: _id,
  });

  logger.info("Check updates for package");

  const nodePackage = toModel(
    await mongo.nodePackages.findOne({ _id }),
    NodePackage
  );

  const updates = new NodePackageUpdates({
    current: nodePackage,
  });

  const { url } = nodePackage;
  if (url) {
    try {
      logger.info(`Load YAML from ${url}`);
      const { data: yaml } = await axios.get(url, {
        headers: {
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
        },
      });
      const updated = toInstance(YAML.parse(yaml) as object, NodePackage);
      validatePackage(updated);
      logger.info("Schema valid for package");
      if (updated.version > nodePackage.version) {
        logger.info("Package has new version");
        assign(updates, { updated });
      } else {
        logger.info("Package has no updates");
      }
    } catch (e) {
      logger.error(e);
      assign(updates, { errors: describeError(e) });
    }
  } else {
    logger.warn("Package has no URL for updates");
    assign(updates, { errors: "Packages has no URL for updates" });
  }

  await redis.rPush(PACKAGES_UPDATES, JSON.stringify(toPlain(updates)));
  await redis.expire(PACKAGES_UPDATES, PACKAGES_UPDATES_TIMEOUT);
}
