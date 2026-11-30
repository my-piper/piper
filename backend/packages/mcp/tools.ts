import { NotFoundError } from "core-kit/types/errors";
import { Deploy } from "models/deploy";
import { User } from "models/user";
import { loadDeploy } from "packages/access/deploys";
import { listPickableDeploys } from "packages/deploy/list-pickable-deploys";
import { LaunchProgress } from "packages/launches/wait-for-launch";
import { BlockedCalls } from "./blocked-calls";
import { callDeployTool } from "./call-deploy-tool";
import { deployTools } from "./deploy-tools";
import { launchToolsOf } from "./launch-tools";
import { errorResult } from "./tool-result";
import { ToolDefinition, ToolResult } from "./types";

/** How a tool call ended, as `piper_mcp_tool_calls_total` counts it. */
export type CallOutcome =
  // the launch finished, failed or was interrupted while the call waited
  | "finished"
  | "failed"
  | "interrupted"
  // the call stopped waiting and answered the running launch
  | "timed_out"
  // the blocked calls were at their cap: the call answered the launch at once
  | "refused"
  // invalid arguments, a missing Deploy or a Launch the endpoint doesn't
  // reach; nothing started
  | "invalid"
  // a launch tool answered without waiting
  | "answered"
  // the request closed while the call waited; the launch goes on
  | "disconnected";

/** A tool call's result and how it ended. */
export type ToolCall = { result: ToolResult; outcome: CallOutcome };

/** How long and how often a call waits, and the process's blocked calls. */
export type WaitPolicy = {
  timeout: number;
  interval: number;
  blocked: BlockedCalls;
};

/** Who calls a tool and how to report back to them. */
export type CallContext = {
  user: User;
  // what names the launches a call starts
  caller: { userAgent?: string; ip: string };
  // aborts once the request closes
  signal?: AbortSignal;
  onProgress?: (progress: LaunchProgress) => void;
  wait: WaitPolicy;
};

/** A tool one MCP endpoint offers. */
export type McpTool = {
  definition: ToolDefinition;
  call(args: unknown, context: CallContext): Promise<ToolCall>;
};

// what of a stored Deploy its tool definition reads
const TOOL_FIELDS = ["pipeline.inputs", "pipeline.description"];

/**
 * The Deploy tools of an endpoint: on `/mcp` the user's own Deploys as
 * `GET /api/me/deploys` lists them, on a per-Deploy URL that Deploy. A call
 * on `/mcp` launches the live Deploy, so one removed since the listing
 * answers an error result.
 */
async function deployToolsOf(user: User, deploy?: Deploy): Promise<McpTool[]> {
  if (deploy) {
    return deployTools([deploy]).map(({ tool }) => ({
      definition: tool,
      call: (args, context) => callDeployTool(deploy, args, context),
    }));
  }

  const listed = await listPickableDeploys(user, TOOL_FIELDS);
  return deployTools(listed).map(({ tool, deploy: { prefix, slug } }) => ({
    definition: tool,
    call: async (args, context) => {
      let live: Deploy;
      try {
        live = await loadDeploy(context.user, { prefix, slug }, "launch");
      } catch (err) {
        if (err instanceof NotFoundError) {
          return { outcome: "invalid", result: errorResult(err.message) };
        }
        throw err;
      }
      return callDeployTool(live, args, context);
    },
  }));
}

/**
 * The tools an MCP endpoint offers the user (ADR 0015), rebuilt per request:
 * on `/mcp` (no `deploy`) the user's own Deploys, on a per-Deploy URL the
 * Deploy loaded for it, then the launch control tools. Deploy tool names
 * never take a launch tool's name (`toolNames`), so both join as they are.
 */
export async function mcpTools(
  user: User,
  deploy?: Deploy
): Promise<McpTool[]> {
  return [
    ...(await deployToolsOf(user, deploy)),
    ...launchToolsOf(user, deploy),
  ];
}
