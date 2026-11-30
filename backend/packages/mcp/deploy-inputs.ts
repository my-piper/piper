import { Deploy } from "models/deploy";
import { NodeInput } from "models/node";
import { deploySockets } from "packages/deploy/deploy-sockets";

/**
 * A Deploy's inputs as a tool lists them: by their `order`, inputs without one
 * or with the same one in the pipeline's order.
 */
export function deployInputs(deploy: Deploy): [string, NodeInput][] {
  return [...deploySockets(deploy).inputs].sort(
    ([, a], [, b]) => (a.order ?? 0) - (b.order ?? 0)
  );
}
