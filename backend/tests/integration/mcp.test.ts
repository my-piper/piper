import "./runtime";
import { pipelineLaunch } from "./fixture";
import { allowTestServer } from "./network";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Progress } from "@modelcontextprotocol/sdk/types.js";
import { createMcpApp, McpAppOptions } from "api/mcp/server";
import { DeployRequest } from "models/deploy-request";
import { Project } from "models/project";
import { User } from "models/user";
import { execute } from "packages/deno/execute";
import { freeze } from "packages/deploy";
import { createApiToken } from "packages/api-tokens/create-api-token";
import { add } from "packages/users/add-user";
import { createServer, Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// the opaque `_id` add() gives the user, also their Deploy prefix (#592)
let USER = "";
const LAUNCH_TOOLS = [
  "list_launches",
  "get_launch",
  "interrupt_launch",
  "get_launch_logs",
];
// each Deploy tool call of a slow launch runs into the short timeout
const SLOW_MS = 2_000;

const echoScript = `export function run({ inputs }) {
  console.info("echo received", JSON.stringify(inputs));
  return { __type: "next", outputs: { result: inputs } };
}`;
const slowScript = `export async function run({ inputs }) {
  await new Promise((resolve) => setTimeout(resolve, ${SLOW_MS}));
  return { __type: "next", outputs: { result: inputs } };
}`;
const sinkScript = `export function run({ inputs }) {
  return { __type: "next", outputs: { result: inputs.value } };
}`;
// fatal, so the node is not retried
const failingScript = `export function run() {
  const error = new Error("sink rejected the value");
  error.code = "FATAL_ERROR";
  throw error;
}`;

type Envelope = {
  launchId: string;
  status: string;
  outputs?: Record<string, unknown>;
  error?: string;
};

type App = { server: Server; url: string };

let token: string;
// waits long enough for every launch of this suite
let app: App;
// gives up on a launch at once: its calls answer a running launch
let quickApp: App;
const clients: Client[] = [];

async function startApp(options: McpAppOptions): Promise<App> {
  const server = createServer(createMcpApp(options));
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve())
  );
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("MCP test server has no TCP address");
  }
  allowTestServer(address.port);
  return { server, url: `http://127.0.0.1:${address.port}` };
}

async function stopApp({ server }: App) {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function deploy(slug: string, scripts: { echo: string; sink: string }) {
  const source = pipelineLaunch();
  source.pipeline.nodes.get("echo_node").script = scripts.echo;
  source.pipeline.nodes.get("sink_node").script = scripts.sink;
  const project = new Project({
    _id: `project-${slug}`,
    title: `Project ${slug}`,
    createdBy: new User({ _id: USER }),
    pipeline: source.pipeline,
    launchRequest: source.launchRequest,
  });
  await freeze(
    project,
    new DeployRequest({
      prefix: USER,
      slug,
      whatIsChanged: "First version of the API",
    })
  );
}

function transport(
  { url }: App,
  path: string,
  { apiToken = token, fetch = globalThis.fetch } = {}
) {
  return new StreamableHTTPClientTransport(new URL(path, url), {
    requestInit: { headers: { authorization: `Bearer ${apiToken}` } },
    fetch,
  });
}

async function connect(path = "/mcp", on = app): Promise<Client> {
  const client = new Client({ name: "piper-integration", version: "1.0.0" });
  clients.push(client);
  await client.connect(transport(on, path));
  return client;
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
  onprogress?: (progress: Progress) => void
) {
  return client.callTool({ name, arguments: args }, undefined, {
    timeout: 14_000,
    onprogress,
  });
}

async function envelope(
  client: Client,
  name: string,
  args: Record<string, unknown> = {}
): Promise<Envelope> {
  const result = await call(client, name, args);
  expect(result.isError).toBeFalsy();
  return result.structuredContent as Envelope;
}

beforeAll(async () => {
  // the Deno service answers once it is up
  await vi.waitFor(
    async () => {
      const result = await execute(
        "export function ready() { return true; }",
        "ready",
        {}
      );
      expect(result.result).toBe(true);
    },
    { timeout: 30_000, interval: 200 }
  );
  ({ _id: USER } = await add({ email: "mcp-user@example.com" }));
  ({ token } = (await createApiToken(new User({ _id: USER }), {
    name: "MCP suite",
    expiresAt: null,
  })) as { token: string });
  await deploy("mcp-echo", { echo: echoScript, sink: sinkScript });
  await deploy("mcp-fail", { echo: echoScript, sink: failingScript });
  await deploy("mcp-slow", { echo: slowScript, sink: sinkScript });
  app = await startApp({
    callTimeout: 12_000,
    pollInterval: 50,
    maxBlocked: 10,
  });
  quickApp = await startApp({
    callTimeout: 200,
    pollInterval: 50,
    maxBlocked: 10,
  });
  // longer than the Deno wait, so a slow start reports that wait's error
}, 90_000);

afterAll(async () => {
  await Promise.allSettled(clients.map((client) => client.close()));
  await Promise.all([app, quickApp].filter(Boolean).map(stopApp));
});

describe("MCP server through the SDK client", () => {
  it("lists the user's Deploys and the launch tools on /mcp", async () => {
    const client = await connect("/mcp");

    const { tools } = await client.listTools();

    expect(tools.map(({ name }) => name)).toEqual([
      // newest deployed first, as GET /api/me/deploys lists them
      "mcp-slow",
      "mcp-fail",
      "mcp-echo",
      ...LAUNCH_TOOLS,
    ]);
    expect(client.getServerVersion()?.name).toBe("piper");
  });

  it("lists one Deploy and the launch tools on its own URL", async () => {
    const client = await connect(`/mcp/${USER}/mcp-echo`);

    const { tools } = await client.listTools();

    expect(tools.map(({ name }) => name)).toEqual([
      "mcp-echo",
      ...LAUNCH_TOOLS,
    ]);
    expect(tools[0]).toMatchObject({
      title: "Project mcp-echo",
      inputSchema: { type: "object", properties: { text: { type: "string" } } },
    });
  });

  it("calls a Deploy tool and answers the finished launch with progress", async () => {
    const client = await connect(`/mcp/${USER}/mcp-echo`);
    const progress: Progress[] = [];

    const result = await call(
      client,
      "mcp-echo",
      { enabled: false, text: "hello" },
      (p) => progress.push(p)
    );

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      launchId: expect.any(String),
      status: "finished",
      outputs: { result: { enabled: false, count: 0, text: "hello" } },
    });
    expect(JSON.parse((result.content as { text: string }[])[0].text)).toEqual(
      result.structuredContent
    );
    expect(progress.length).toBeGreaterThan(0);
    // done Nodes out of both, sent only when the count grows
    expect(progress.every(({ total }) => total === 2)).toBe(true);
    const counts = progress.map(({ progress: done }) => done);
    expect(counts).toEqual([...new Set(counts)].sort());
  });

  it("starts nothing when a call lacks a required input", async () => {
    const client = await connect("/mcp");

    const result = await call(client, "mcp-echo", { text: "incomplete" });

    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      { type: "text", text: "Missing required inputs: enabled" },
    ]);
  });

  it("answers a failed launch as an error naming it", async () => {
    const client = await connect("/mcp");

    const result = await call(client, "mcp-fail", {
      enabled: false,
      text: "rejected",
    });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    const [{ text }] = result.content as { text: string }[];
    expect(text).toMatch(/^Launch [A-Za-z0-9_-]+ failed: /);
    expect(text).toContain("sink rejected the value");
  });

  it("lists the launches of a Deploy and reads their logs", async () => {
    const client = await connect("/mcp");
    const { launchId } = await envelope(client, "mcp-echo", {
      enabled: false,
      text: "listed",
    });

    const { launches } = (await envelope(client, "list_launches", {
      deploy: `${USER}/mcp-echo`,
    })) as unknown as { launches: Record<string, unknown>[] };
    const logs = (await envelope(client, "get_launch_logs", {
      launchId,
      node: "echo_node",
    })) as unknown as { available: boolean; lines: object[] };

    expect(launches[0]).toMatchObject({
      launchId,
      status: "finished",
      deploy: `${USER}/mcp-echo`,
      project: "Project mcp-echo",
    });
    expect(launches.every(({ deploy }) => deploy === `${USER}/mcp-echo`)).toBe(
      true
    );
    expect(logs.available).toBe(true);
    expect(logs.lines).toContainEqual(
      expect.objectContaining({
        node: "echo_node",
        level: "info",
        message: expect.stringContaining('"text":"listed"'),
      })
    );
  });

  it("follows a slow launch with get_launch until it finished", async () => {
    const quick = await connect("/mcp", quickApp);
    const client = await connect("/mcp");

    const started = await envelope(quick, "mcp-slow", {
      enabled: false,
      text: "slow",
    });
    const running = await envelope(client, "get_launch", {
      launchId: started.launchId,
    });
    const finished = await envelope(client, "get_launch", {
      launchId: started.launchId,
      waitSeconds: 10,
    });

    expect(started).toEqual({
      launchId: expect.any(String),
      status: "running",
    });
    expect(running).toMatchObject({ status: "running" });
    expect(finished).toMatchObject({
      launchId: started.launchId,
      status: "finished",
      outputs: { result: { enabled: false, count: 0, text: "slow" } },
    });
  });

  it("interrupts a slow launch", async () => {
    const quick = await connect("/mcp", quickApp);
    const client = await connect("/mcp");
    const { launchId } = await envelope(quick, "mcp-slow", {
      enabled: false,
      text: "stopped",
    });

    const interrupted = await envelope(client, "interrupt_launch", {
      launchId,
    });
    const read = await envelope(client, "get_launch", { launchId });

    expect(interrupted).toMatchObject({ launchId, status: "interrupted" });
    expect(read).toMatchObject({ launchId, status: "interrupted" });
  });

  it("refuses a wrong token with 401 and WWW-Authenticate: Bearer", async () => {
    const responses: Response[] = [];
    const client = new Client({ name: "piper-integration", version: "1.0.0" });
    const refused = transport(app, "/mcp", {
      apiToken: `${token}x`,
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        responses.push(response.clone());
        return response;
      },
    });

    const connecting = client.connect(refused);

    await expect(connecting).rejects.toBeInstanceOf(StreamableHTTPError);
    await expect(connecting).rejects.toMatchObject({ code: 401 });
    expect(responses[0].status).toBe(401);
    expect(responses[0].headers.get("www-authenticate")).toBe("Bearer");
    expect(await responses[0].json()).toEqual({
      jsonrpc: "2.0",
      error: { code: -32001, message: "Wrong API token" },
      id: null,
    });
  });
});
