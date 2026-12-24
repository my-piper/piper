import * as sentry from "@sentry/node";
import os from "os";
import path from "path";
import { createLogger } from "utils/logger";
import { SENTRY_DSN } from "./consts";
import { limitBreadcrumb, limitEvent } from "./limit-event";

const logger = createLogger("sentry");
logger.info(SENTRY_DSN ? `Use DSN: ${SENTRY_DSN}` : "No DSN configured");

// Errors only: our Sentry drops performance transactions, so none are sent.
// Without `tracesSampleRate` tracing is off; `0` would keep it enabled and
// only sample nothing (#846).
// The SDK reads the machine, build and environment from SENTRY_NAME,
// SENTRY_RELEASE and SENTRY_ENVIRONMENT (docs/error-reporting.md).
sentry.init({
  dsn: SENTRY_DSN,
  beforeSend: limitEvent,
  beforeBreadcrumb: limitBreadcrumb,
});

// on the global scope: a tag set by `sentry.setTag` misses the requests, which
// have scopes of their own
sentry.getGlobalScope().setTags({
  // the entrypoint: server, worker, periodic, …
  component: path.parse(process.argv[1] ?? "").name || "unknown",
  // in Docker the hostname is the container's id
  container: os.hostname(),
});

export default sentry;
