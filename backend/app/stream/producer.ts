import sentry from "app/sentry";
import { secondsToMilliseconds } from "date-fns";
import { Partitioners } from "kafkajs";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import { createLogger } from "utils/logger";
import { closeOnShutdown } from "utils/shutdown";
import kafka from "./kafka";

const logger = createLogger("stream");

const RECONNECT_DELAY = secondsToMilliseconds(5);
const FLUSH_TIMEOUT = secondsToMilliseconds(5);

// one producer for every stream of the process
const producer = kafka.producer({
  createPartitioner: Partitioners.DefaultPartitioner,
});

let down = false;

/** Reports an outage once: later failures are logged at debug until it ends. */
function failed(err: Error) {
  if (down) {
    logger.debug(`Kafka still fails: ${err.message}`);
    return;
  }
  down = true;
  logger.error(`Kafka fails, messages are dropped: ${err.message}`);
  sentry.captureException(err);
}

// any success ends the outage, whichever topic failed: a rarely used one
// would otherwise keep the next outages unreported
function succeeded() {
  if (down) {
    down = false;
    logger.info("Kafka works again");
  }
}

let closing = false;
let connecting: Promise<void> | null = null;

/**
 * Connects the producer in the background and keeps trying: a process works
 * without Kafka, it only loses its analytics. Once connected, the client
 * reconnects by itself when it sends.
 */
export function connectProducer() {
  connecting = producer.connect().then(succeeded, (err: Error) => {
    failed(err);
    if (!closing) {
      setTimeout(connectProducer, RECONNECT_DELAY).unref();
    }
  });
}

const pending = new Set<Promise<void>>();

async function deliver(topic: string, value: string) {
  try {
    // a message sent while the producer connects waits for that attempt
    await connecting;
    await producer.send({ topic, messages: [{ value }] });
    succeeded();
  } catch (err) {
    workerMetrics.observeStreamDropped(topic);
    failed(err as Error);
  }
}

/** Sends a message in the background; one Kafka doesn't take is dropped. */
export function send(topic: string, value: string) {
  const sending = deliver(topic, value).finally(() => pending.delete(sending));
  pending.add(sending);
}

/** Lets pending messages out, for up to 5 s, and disconnects. */
export async function closeProducer() {
  closing = true;
  const flushed = Promise.all(pending).then(() => producer.disconnect());
  const timeout = new Promise<"timeout">((resolve) =>
    setTimeout(() => resolve("timeout"), FLUSH_TIMEOUT)
  );
  if ((await Promise.race([flushed, timeout])) === "timeout") {
    logger.warn(`${pending.size} messages were not sent before the exit`);
  }
}

closeOnShutdown("kafka", closeProducer);
