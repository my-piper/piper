import { notify } from "app/io";
import { LAUNCH_ROOM } from "consts/rooms";
import { PipelineEvent } from "models/events";
import { Launch } from "models/launch";
import { OutcomeNotifier } from "packages/nodes/apply-outcome";
import { createLogger } from "utils/logger";
import { mapTo } from "utils/transform";

/**
 * Tells the sockets what a Launch's Nodes do: its watchers every node and
 * pipeline event. `node` is the Node whose job tells it, for the logs.
 */
export function socketNotifier(launch: Launch, node: string): OutcomeNotifier {
  const logger = createLogger("process-node", {
    launch: launch._id,
    node,
  });
  return {
    node: (id, event) => {
      logger.info(`Notify ${event}`);
      notify(
        LAUNCH_ROOM(launch._id),
        event,
        mapTo({ launch: launch._id, node: id }, PipelineEvent)
      );
    },
    pipeline: (type, event = null) => {
      logger.info(`Notify ${type}`);
      notify(LAUNCH_ROOM(launch._id), type, event);
    },
  };
}
