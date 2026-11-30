import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import {
  CallToolRequest,
  CallToolRequestSchema,
  CallToolResult,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  ServerNotification,
  ServerRequest,
} from "@modelcontextprotocol/sdk/types.js";
import { createLogger } from "core-kit/packages/logger";
import { Deploy } from "models/deploy";
import { User } from "models/user";
import { CallMetricOutcome, McpMetrics } from "packages/mcp/metrics";
import { progressReporter } from "packages/mcp/progress";
import { CallContext, McpTool, mcpTools, WaitPolicy } from "packages/mcp/tools";

const logger = createLogger("mcp");

const INSTRUCTIONS =
  "Each Deploy tool runs a Piper pipeline Deploy and waits for its outputs. " +
  'A call that takes longer answers { launchId, status: "running" }: the ' +
  "launch keeps running. Follow it with get_launch (waitSeconds waits for " +
  "it), read its logs with get_launch_logs, stop it with interrupt_launch " +
  "and find launches with list_launches.";

type CallExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;

/**
 * A request handler that answers an unexpected failure as a bare JSON-RPC
 * internal error: the full error goes to the log, never to the client. An
 * McpError the handler meant (an unknown tool) passes as it is.
 */
function guarded<A extends unknown[], R>(
  handler: (...args: A) => Promise<R>
): (...args: A) => Promise<R> {
  return async (...args) => {
    try {
      return await handler(...args);
    } catch (err) {
      if (err instanceof McpError) {
        throw err;
      }
      logger.error(err);
      throw new McpError(ErrorCode.InternalError, "Internal server error");
    }
  };
}

export type ToolServerOptions = {
  user: User;
  // the Deploy of a per-Deploy URL; none on `/mcp`
  deploy?: Deploy;
  caller: CallContext["caller"];
  wait: WaitPolicy;
  metrics: McpMetrics;
};

/**
 * The MCP server of one request (stateless Streamable HTTP, ADR 0015): it
 * lists the endpoint's tools and calls them as the token's user. The tools
 * are built once per request, and only when the request needs them.
 */
export function createToolServer({
  user,
  deploy,
  caller,
  wait,
  metrics,
}: ToolServerOptions): Server {
  const server = new Server(
    { name: "piper", version: "1.0.0" },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS }
  );

  let tools: Promise<McpTool[]> | undefined;
  const toolsOf = () => (tools ??= mcpTools(user, deploy));

  server.setRequestHandler(
    ListToolsRequestSchema,
    guarded(async () => ({
      tools: (await toolsOf()).map(({ definition }) => definition),
    }))
  );

  server.setRequestHandler(
    CallToolRequestSchema,
    guarded(async (request: CallToolRequest, extra: CallExtra) => {
      // each call is counted once, with its duration, however it ends
      const started = process.hrtime.bigint();
      let outcome: CallMetricOutcome = "error";
      try {
        const { name, arguments: args, _meta } = request.params;
        const tool = (await toolsOf()).find(
          ({ definition }) => definition.name === name
        );
        if (!tool) {
          outcome = "invalid";
          throw new McpError(
            ErrorCode.InvalidParams,
            `Tool ${name} is not found`
          );
        }

        const progressToken = _meta?.progressToken;
        const onProgress =
          progressToken === undefined
            ? undefined
            : progressReporter((progress) => {
                extra
                  .sendNotification({
                    method: "notifications/progress",
                    params: { progressToken, ...progress },
                  })
                  .catch((err) => logger.warn(err));
              });

        const call = await tool.call(args, {
          user,
          caller,
          signal: extra.signal,
          onProgress,
          wait,
        });
        outcome = call.outcome;
        return call.result as CallToolResult;
      } finally {
        metrics.observeCall(
          outcome,
          Number(process.hrtime.bigint() - started) / 1e9
        );
      }
    })
  );

  return server;
}
