import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  MCP_CALL_TIMEOUT,
  MCP_MAX_BLOCKED,
  MCP_POLL_INTERVAL,
} from "consts/mcp";
import { mountHealth } from "api/health";
import { createLogger } from "core-kit/packages/logger";
import { NotFoundError } from "core-kit/types/errors";
import express, { NextFunction, Request, Response } from "express";
import { Deploy } from "models/deploy";
import { loadDeploy } from "packages/access/deploys";
import { BlockedCalls } from "packages/mcp/blocked-calls";
import { Probes } from "packages/health";
import { createMcpMetrics } from "packages/mcp/metrics";
import { IP_ADDRESS_HEADER } from "utils/http";
import { authenticate } from "./auth";
import { rpcError, RPC_ERRORS } from "./rpc-error";
import { createToolServer } from "./tool-server";

const logger = createLogger("mcp");

const ENDPOINTS = ["/mcp", "/mcp/:slug", "/mcp/:prefix/:slug"];

export type McpAppOptions = {
  // ms a Deploy tool call waits for its launch
  callTimeout: number;
  // ms between two looks at the launch
  pollInterval: number;
  // calls the app lets wait at once
  maxBlocked: number;
};

const ENV_OPTIONS: McpAppOptions = {
  callTimeout: MCP_CALL_TIMEOUT,
  pollInterval: MCP_POLL_INTERVAL,
  maxBlocked: MCP_MAX_BLOCKED,
};

// a slug or prefix an answer may repeat; another one is not echoed
const ADDRESS_PART = /^[A-Za-z0-9_.-]{1,128}$/;

function notFoundMessage(slug: string) {
  return ADDRESS_PART.test(slug)
    ? `Deploy ${slug} is not found`
    : "Deploy is not found";
}

type BodyError = Error & { type?: string; status?: number; expose?: boolean };

// a body-parser failure the client caused: its status and a fixed message
function clientBodyError(err: BodyError): [number, number, string] | null {
  if (err.type === "entity.parse.failed") {
    return [400, RPC_ERRORS.parse, "Parse error"];
  }
  const status = err.status;
  if (!err.expose || !status || status < 400 || status >= 500) {
    return null;
  }
  return [
    status,
    RPC_ERRORS.invalidRequest,
    status === 413 ? "Request body is too large" : "Invalid request body",
  ];
}

/**
 * The MCP server (ADR 0015): stateless Streamable HTTP on `POST /mcp` (the
 * token user's own Deploys) and `POST /mcp/[:prefix/]:slug` (that one
 * Deploy), authenticated by the user's API token. `/metrics` and the
 * health probes (`/livez`, `/readyz`, `/health`) need no token: they are for
 * the internal scrape and the orchestrator only.
 */
export function createMcpApp(
  options: McpAppOptions = ENV_OPTIONS,
  probes: Probes = {}
) {
  const app = express();
  app.disable("x-powered-by");
  const blocked = new BlockedCalls(options.maxBlocked);
  const metrics = createMcpMetrics(blocked);
  const wait = {
    timeout: options.callTimeout,
    interval: options.pollInterval,
    blocked,
  };

  mountHealth(app, probes);

  app.get("/metrics", async (_req: Request, res: Response) => {
    try {
      const body = await metrics.render();
      res.set("Content-Type", metrics.contentType);
      res.send(body);
    } catch (err) {
      logger.error(err);
      res.status(500).type("text/plain").send("Metrics are unavailable");
    }
  });

  const serve = async (req: Request, res: Response) => {
    const user = await authenticate(req, res);
    if (!user) {
      return;
    }

    let deploy: Deploy | undefined;
    const { prefix, slug } = req.params;
    if (slug) {
      try {
        deploy = await loadDeploy(user, { prefix, slug }, "launch");
      } catch (err) {
        if (err instanceof NotFoundError) {
          rpcError(res, 404, RPC_ERRORS.notFound, notFoundMessage(slug));
          return;
        }
        throw err;
      }
    }

    const server = createToolServer({
      user,
      deploy,
      caller: {
        userAgent: req.headers["user-agent"],
        ip: (req.headers[IP_ADDRESS_HEADER] as string) || req.ip,
      },
      wait,
      metrics,
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    // a closed request aborts the calls waiting on it, not their launches
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  };

  const json = express.json({ limit: "2mb" });
  for (const endpoint of ENDPOINTS) {
    app.post(endpoint, json, (req: Request, res: Response) => {
      serve(req, res).catch((err) => {
        logger.error(err);
        if (!res.headersSent) {
          rpcError(res, 500, RPC_ERRORS.internal, "Internal server error");
        }
      });
    });
    // stateless: no SSE stream to resume and no session to end
    app.all(endpoint, (_req: Request, res: Response) => {
      res.set("Allow", "POST");
      rpcError(res, 405, RPC_ERRORS.methodNotAllowed, "Method not allowed");
    });
  }

  app.use((_req: Request, res: Response) => {
    res.sendStatus(404);
  });

  // a body the parser refused keeps its 4xx status; anything else is ours
  app.use(
    (err: BodyError, _req: Request, res: Response, next: NextFunction) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const client = clientBodyError(err);
      if (client) {
        rpcError(res, ...client);
        return;
      }
      logger.error(err);
      rpcError(res, 500, RPC_ERRORS.internal, "Internal server error");
    }
  );

  return app;
}
