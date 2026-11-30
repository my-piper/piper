import { Deploy } from "models/deploy";
import { deploySockets } from "packages/deploy/deploy-sockets";
import { typeSchema } from "./io-types";
import { ObjectSchema } from "./types";

/** The launch statuses a Deploy tool result reports. */
export const DEPLOY_TOOL_STATUSES = ["finished", "running"];

/**
 * The schema of a Deploy's pipeline outputs: one property per output, typed
 * as `typeSchema` maps them (media as URI strings) and titled. None is
 * required: a launch finishes without the outputs no Flow fills.
 */
export function outputsSchema(deploy: Deploy): ObjectSchema {
  const { outputs } = deploySockets(deploy);
  return {
    type: "object",
    properties: Object.fromEntries(
      [...outputs].map(([id, { type, title }]) => [
        id,
        { ...typeSchema(type), ...(title && { title }) },
      ])
    ),
  };
}

/**
 * The `outputSchema` of a Deploy's tool: the launch envelope `{ launchId,
 * status, outputs? }` (`launchResult`), with `outputs` as `outputsSchema`
 * describes them, so a call that stops waiting conforms too.
 */
export function outputSchema(deploy: Deploy): ObjectSchema {
  return {
    type: "object",
    properties: {
      launchId: { type: "string" },
      status: { type: "string", enum: DEPLOY_TOOL_STATUSES },
      outputs: outputsSchema(deploy),
    },
    required: ["launchId", "status"],
  };
}
