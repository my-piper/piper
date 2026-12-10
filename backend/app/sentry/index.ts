import * as sentry from "@sentry/node";
import { createLogger } from "utils/logger";
import { SENTRY_DSN } from "./consts";

const logger = createLogger("sentry");
logger.info(SENTRY_DSN ? `Use DSN: ${SENTRY_DSN}` : "No DSN configured");

// Errors only: our Sentry drops performance transactions, so none are sent.
// Without `tracesSampleRate` tracing is off; `0` would keep it enabled and
// only sample nothing (#846).
sentry.init({
  dsn: SENTRY_DSN,
});

export default sentry;
