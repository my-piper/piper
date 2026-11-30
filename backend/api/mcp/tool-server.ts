import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  CallToolResult,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { createLogger } from "core-kit/packages/logger";
import { Deploy } from "models/deploy";
import { User } from "models/user";
import { CallMetricOutcome, McpMetrics } from "packages/mcp/metrics";
import { progressReporter } from "packages/mcp/progress";
import { CallContext, McpTool, mcpTools, WaitPolicy } from "packages/mcp/tools";

const logger = createLogger("mcp");

const INSTRUCTIONS =
  "Each tool runs a Piper pipeline Deploy and waits for its outputs. A call " +
  'that takes longer answers { launchId, status: "running" }: the launch ' +
  "keeps running.";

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

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: (await toolsOf()).map(({ definition }) => definition),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const started = process.hrtime.bigint();
    const observe = (outcome: CallMetricOutcome) =>
      metrics.observeCall(
        outcome,
        Number(process.hrtime.bigint() - started) / 1e9
      );
    const { name, arguments: args, _meta } = request.params;
    const tool = (await toolsOf()).find(
      ({ definition }) => definition.name === name
    );
    if (!tool) {
      observe("invalid");
      throw new McpError(ErrorCode.InvalidParams, `Tool ${name} is not found`);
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

    let outcome: CallMetricOutcome = "error";
    try {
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
      observe(outcome);
    }
  });

  return server;
}
