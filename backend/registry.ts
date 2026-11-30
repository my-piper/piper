import "core-kit/env";
import "reflect-metadata";

import { REGISTRY_BUCKET_NAME, REGISTRY_PORT } from "consts/registry";
import { createLogger } from "core-kit/packages/logger";
import { createRegistryApp } from "api/registry/server";
import { s3BucketCheck } from "packages/health/s3";
import { closeServer, onShutdown } from "utils/shutdown";

const logger = createLogger("registry");

const server = createRegistryApp({
  ready: [s3BucketCheck(REGISTRY_BUCKET_NAME)],
}).listen(REGISTRY_PORT, () => {
  logger.info(`Package registry is listening on ${REGISTRY_PORT}`);
});
onShutdown(logger, () => closeServer(server));
