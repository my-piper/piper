// eslint-disable-next-line no-restricted-imports -- layering debt #438
import { queues } from "app/queues";
import error from "./process-node-error";
import handler from "./process-node-handler";

queues.nodes.process.deferred.process(handler, error);
