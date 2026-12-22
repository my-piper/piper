import sentry from "app/sentry";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import { createLogger } from "utils/logger";
import { mapTo, toPlain } from "utils/transform";
import { send } from "./producer";

const logger = createLogger("stream");

export class Stream<T extends object> {
  constructor(
    private topic: string,
    private model: new () => T
  ) {}

  /**
   * Hands the message over and returns: a slow or missing Kafka never holds
   * up the caller, and a message that can't be sent never fails it (#1072).
   */
  send(message: Partial<T>): void {
    let value: string;
    try {
      value = JSON.stringify(toPlain(mapTo(message, this.model)));
    } catch (err) {
      logger.error(`Couldn't serialize a message: ${(err as Error).message}`);
      sentry.captureException(err);
      workerMetrics.observeStreamDropped(this.topic);
      return;
    }
    send(this.topic, value);
  }
}
