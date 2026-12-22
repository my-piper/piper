import { secondsToMilliseconds } from "date-fns";
import env from "utils/env";

export const BULL_REDIS_HOST = env["BULL_REDIS_HOST"] || "redis";
export const BULL_REDIS_PORT =
  (() => {
    const port = process.env["BULL_REDIS_PORT"];
    if (port) {
      return parseInt(port);
    }
    return 0;
  })() || 6379;
export const BULL_REDIS_DB =
  (() => {
    const port = process.env["BULL_REDIS_DB"];
    if (port) {
      return parseInt(port);
    }
    return 0;
  })() || 5;

// Idle time before the first TCP probe. ioredis's default, 0, leaves it to
// the kernel: 2 hours, so a connection dropped silently stayed unnoticed
// (#1071).
export const BULL_REDIS_KEEP_ALIVE = secondsToMilliseconds(5);

// A command without a reply for this long means a dead connection: the client
// replaces it and sends the command again. Longer than BullMQ's blocking
// reads, which wait up to 10 s for a job. ioredis 5.6 keeps the timer of a
// connection that closed with a command waiting, so an ordinary outage may be
// followed by one more reconnect.
export const BULL_REDIS_SOCKET_TIMEOUT = secondsToMilliseconds(30);
