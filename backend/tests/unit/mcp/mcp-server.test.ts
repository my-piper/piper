import { httpDoubles, liveState } from "../../helpers/http-boundaries";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore, seedVersion } from "../../helpers/deploy-store";
import { allowHttpTestServer } from "../../helpers/network";
import { userToken } from "../../fixtures/http";
import { pipelineFixture } from "../../fixtures/pipeline";
import { toInstance } from "utils/transform";
import { Launch } from "models/launch";
import type { Check } from "packages/health";
import { createServer, Server } from "node:http";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const LAUNCH_ID = "http-generated-id";
const LAUNCH_TOOLS = [
  "list_launches",
  "get_launch",
  "interrupt_launch",
  "get_launch_logs",
];
const ACCEPT = "application/json, text/event-stream";

type McpAppOptions = {
  callTimeout: number;
  pollInterval: number;
  maxBlocked: number;
};

type RpcMessage = {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
};

let issueApiToken: ReturnType<typeof httpScenario>["issueApiToken"];
let server: Server;
let agent: ReturnType<typeof request.agent>;
let token: string;

function deployFixture(changes: object = {}) {
  return {
    _id: "owner-user/summarizer",
    prefix: "owner-user",
    slug: "summarizer",
    deployedAt: "2025-06-01T00:00:00.000Z",
    project: {
      _id: "project-http",
      title: "Summarizer",
      createdBy: { _id: "owner-user" },
    },
    pipeline: pipelineFixture(),
    ...changes,
  };
}

async function startApp(
  options: Partial<McpAppOptions> = {},
  probes: { ready?: Check[] } = {}
) {
  vi.resetModules();
  // Initialize the real decorators before loading the app through mocks.
  await import("types/errors");
  const { createMcpApp } = await import("api/mcp/server");
  server = createServer(
    createMcpApp(
      {
        callTimeout: 2_000,
        pollInterval: 10,
        maxBlocked: 100,
        ...options,
      },
      probes
    )
  );
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve())
  );
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("MCP test server has no TCP address");
  allowHttpTestServer(address.port);
  agent = request.agent(`http://127.0.0.1:${address.port}`).timeout(5_000);
}

async function apiToken(user = "owner-user") {
  return issueApiToken(user);
}

function storeLiveDeploy(changes: object = {}) {
  const deploy = deployFixture(changes);
  deployStore.live.set(
    `deploy:${deploy.prefix}:${deploy.slug}`,
    JSON.stringify(deploy)
  );
}

// the JSON-RPC messages of a Streamable HTTP answer, SSE or plain JSON
function messagesOf(response: request.Response): RpcMessage[] {
  if (!response.headers["content-type"]?.startsWith("text/event-stream")) {
    return [response.body as RpcMessage];
  }
  return response.text
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice("data: ".length)) as RpcMessage);
}

function rpc(
  path: string,
  method: string,
  params: object = {},
  headers: Record<string, string> = { authorization: `Bearer ${token}` }
) {
  return agent
    .post(path)
    .set("accept", ACCEPT)
    .set("content-type", "application/json")
    .set(headers)
    .send({ jsonrpc: "2.0", id: 1, method, params });
}

async function callTool(
  args: object,
  { path = "/mcp/owner-user/summarizer", meta = {} } = {}
) {
  const response = await rpc(path, "tools/call", {
    name: "summarizer",
    arguments: args,
    _meta: meta,
  });
  const messages = messagesOf(response);
  return {
    response,
    result: messages.find(({ id }) => id === 1)?.result,
    notifications: messages.filter(({ method }) => method),
  };
}

// runs once the launch's start Node is planned, as a worker would
function whenNodePlanned(work: (launch: Launch) => Promise<unknown>) {
  const launch = toInstance(
    { _id: LAUNCH_ID, pipeline: pipelineFixture() },
    Launch
  );
  httpDoubles.plans.rapid.mockImplementation(async () => {
    setTimeout(() => void work(launch), 50);
  });
}

function finishLaunch() {
  whenNodePlanned((launch) =>
    liveState.nodeCompleted(
      launch,
      "echo_node",
      {
        processed: true,
        pipelineOutputs: { result: '{"answer":42}' },
      },
      null
    )
  );
}

async function metricsText() {
  return (await agent.get("/metrics")).text;
}

beforeEach(async () => {
  ({ issueApiToken } = httpScenario());
  deployStore.clear();
  // waiting measures real time; tokens are signed and checked on it too
  vi.useRealTimers();
  token = await apiToken();
});

afterEach(async () => {
  if (!server?.listening) return;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("MCP authentication", () => {
  beforeEach(async () => {
    await startApp();
  });

  it.each([
    {
      scheme: "a Bearer token",
      headers: () => ({ authorization: `Bearer ${token}` }),
    },
    { scheme: "the api-token header", headers: () => ({ "api-token": token }) },
  ])("accepts $scheme", async ({ headers }) => {
    const response = await rpc("/mcp", "tools/list", {}, headers());

    expect(response.status).toBe(200);
    const { tools } = messagesOf(response)[0].result as {
      tools: { name: string }[];
    };
    expect(tools.map(({ name }) => name)).toEqual(LAUNCH_TOOLS);
  });

  it.each([
    { scheme: "no token", headers: () => ({}), text: "You aren't logged" },
    {
      scheme: "a user token",
      headers: () => ({ "user-token": userToken() }),
      text: "You aren't logged",
    },
    {
      scheme: "a wrong Bearer token",
      headers: () => ({ authorization: `Bearer ${userToken("other-user")}` }),
      text: "Wrong API token",
    },
    {
      scheme: "a wrong api-token",
      headers: () => ({ "api-token": "not-a-token" }),
      text: "Wrong API token",
    },
  ])("answers 401 for $scheme", async ({ headers, text }) => {
    const response = await rpc("/mcp", "tools/list", {}, headers());

    expect(response.status).toBe(401);
    expect(response.headers["www-authenticate"]).toBe("Bearer");
    expect(response.headers["content-type"]).toMatch(/^application\/json/);
    expect(response.body).toEqual({
      jsonrpc: "2.0",
      error: { code: -32001, message: text },
      id: null,
    });
  });

  it.each([
    { method: "get", path: "/mcp" },
    { method: "delete", path: "/mcp" },
    { method: "get", path: "/mcp/owner-user/summarizer" },
    { method: "delete", path: "/mcp/summarizer" },
  ] as const)("answers $method $path with 405", async ({ method, path }) => {
    const response = await agent[method](path).set(
      "authorization",
      `Bearer ${token}`
    );

    expect(response.status).toBe(405);
    expect(response.headers.allow).toBe("POST");
  });
});

describe("MCP tools/list", () => {
  beforeEach(async () => {
    await startApp();
  });

  it("lists the user's own Deploys on /mcp, a launch tool's name suffixed", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "project-http" },
    ]);
    seedVersion(deployFixture());
    seedVersion(
      deployFixture({
        slug: "get_launch",
        deployedAt: "2025-05-01T00:00:00.000Z",
      })
    );

    const response = await rpc("/mcp", "tools/list");

    const { tools } = messagesOf(response)[0].result as {
      tools: { name: string; title: string }[];
    };
    expect(tools.map(({ name, title }) => ({ name, title }))).toEqual([
      { name: "summarizer", title: "Summarizer" },
      {
        name: expect.stringMatching(/^get_launch__[0-9a-f]{8}$/),
        title: "Summarizer",
      },
      { name: "list_launches", title: "List launches" },
      { name: "get_launch", title: "Get launch" },
      { name: "interrupt_launch", title: "Interrupt launch" },
      { name: "get_launch_logs", title: "Get launch logs" },
    ]);
  });

  it("lists only the Deploy of a per-Deploy URL, whoever owns it", async () => {
    token = await apiToken("other-user");
    storeLiveDeploy();

    const response = await rpc("/mcp/owner-user/summarizer", "tools/list");

    expect(response.status).toBe(200);
    expect(messagesOf(response)[0].result).toEqual({
      tools: [
        expect.objectContaining({
          name: "summarizer",
          title: "Summarizer",
          inputSchema: expect.objectContaining({
            type: "object",
            properties: expect.objectContaining({
              count: { type: "integer", title: "count", default: 5 },
            }),
          }),
          annotations: { readOnlyHint: false, openWorldHint: true },
        }),
        ...LAUNCH_TOOLS.map((name) => expect.objectContaining({ name })),
      ],
    });
  });

  it("answers 404 for a missing Deploy", async () => {
    const response = await rpc("/mcp/owner-user/missing", "tools/list");

    expect(response.status).toBe(404);
    expect(response.headers["content-type"]).toMatch(/^application\/json/);
    expect(response.body).toEqual({
      jsonrpc: "2.0",
      error: { code: -32002, message: "Deploy missing is not found" },
      id: null,
    });
  });

  it("doesn't repeat a slug outside the address characters", async () => {
    const response = await rpc("/mcp/owner-user/%3Cb%3Ex", "tools/list");

    expect(response.status).toBe(404);
    expect(response.body.error).toEqual({
      code: -32002,
      message: "Deploy is not found",
    });
  });

  it("keeps the 413 of a body over 2 MB", async () => {
    const response = await agent
      .post("/mcp")
      .set("accept", ACCEPT)
      .set("content-type", "application/json")
      .set("authorization", `Bearer ${token}`)
      .send(JSON.stringify({ padding: "x".repeat(3 * 1024 * 1024) }));

    expect(response.status).toBe(413);
    expect(response.body).toEqual({
      jsonrpc: "2.0",
      error: { code: -32600, message: "Request body is too large" },
      id: null,
    });
  });

  it("answers 400 with a parse error for a body that isn't JSON", async () => {
    const response = await agent
      .post("/mcp")
      .set("accept", ACCEPT)
      .set("content-type", "application/json")
      .set("authorization", `Bearer ${token}`)
      .send("{not json");

    expect(response.status).toBe(400);
    expect(response.body.error).toEqual({
      code: -32700,
      message: "Parse error",
    });
  });

  it("answers a bare internal error when listing fails", async () => {
    vi.spyOn(deployStore, "listCurrent").mockRejectedValue(
      new Error("Mongo is down at mongo-0:27017")
    );

    const response = await rpc("/mcp", "tools/list");

    const { error } = messagesOf(response)[0];
    expect(error.code).toBe(-32603);
    expect(JSON.stringify(error)).not.toContain("Mongo");
    expect(error).not.toHaveProperty("data");
  });

  it("counts a call whose listing fails as an error, once", async () => {
    vi.spyOn(deployStore, "listCurrent").mockRejectedValue(
      new Error("Mongo is down")
    );

    const { response } = await callTool({}, { path: "/mcp" });

    expect(messagesOf(response)[0].error.code).toBe(-32603);
    const metrics = await metricsText();
    expect(metrics).toContain('piper_mcp_tool_calls_total{outcome="error"} 1');
    expect(metrics).toContain("piper_mcp_call_duration_seconds_count 1");
  });

  it("answers an error for a tool it doesn't offer", async () => {
    storeLiveDeploy();

    const response = await rpc("/mcp/owner-user/summarizer", "tools/call", {
      name: "translator",
      arguments: {},
    });

    expect(messagesOf(response)[0].error).toMatchObject({
      code: -32602,
      message: expect.stringContaining("Tool translator is not found"),
    });
    expect(await metricsText()).toContain(
      'piper_mcp_tool_calls_total{outcome="invalid"} 1'
    );
  });

  it("lists an unprefixed Deploy on /mcp/:slug", async () => {
    deployStore.live.set(
      "deploy:summarizer",
      JSON.stringify(deployFixture({ _id: "summarizer", prefix: null }))
    );

    const response = await rpc("/mcp/summarizer", "tools/list");

    const { tools } = messagesOf(response)[0].result as {
      tools: { name: string }[];
    };
    expect(tools.map(({ name }) => name)).toEqual([
      "summarizer",
      ...LAUNCH_TOOLS,
    ]);
  });

  it("suffixes a per-Deploy tool named like a launch tool", async () => {
    storeLiveDeploy({ _id: "owner-user/get_launch", slug: "get_launch" });

    const response = await rpc("/mcp/owner-user/get_launch", "tools/list");

    const { tools } = messagesOf(response)[0].result as {
      tools: { name: string }[];
    };
    expect(tools.map(({ name }) => name)).toEqual([
      expect.stringMatching(/^get_launch__[0-9a-f]{8}$/),
      ...LAUNCH_TOOLS,
    ]);
  });
});

describe("MCP Deploy tool calls", () => {
  beforeEach(() => {
    storeLiveDeploy();
  });

  it("answers an error result for an Archived Project's Deploy", async () => {
    await startApp();
    deployStore.projects.set("project-http", {
      _id: "project-http",
      archive: { createdBy: { _id: "owner-user" } },
    });

    const { result } = await callTool({ text: "hello" });

    expect(result).toMatchObject({
      isError: true,
      content: [
        {
          type: "text",
          text: expect.stringContaining(
            "Deploy summarizer can't be called: its project is archived"
          ),
        },
      ],
    });
    expect(httpDoubles.launches.insertOne).not.toHaveBeenCalled();
    expect(await metricsText()).toContain(
      'piper_mcp_tool_calls_total{outcome="invalid"} 1'
    );
  });

  it("launches the Deploy as the caller and answers its outputs", async () => {
    await startApp();
    finishLaunch();

    const response = await agent
      .post("/mcp/owner-user/summarizer")
      .set("accept", ACCEPT)
      .set("authorization", `Bearer ${token}`)
      .set("user-agent", "claude-code/2.0")
      .set("cf-connecting-ip", "203.0.113.7")
      .send({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "summarizer", arguments: { text: "hello" } },
      });

    expect(messagesOf(response)[0].result).toEqual({
      structuredContent: {
        launchId: LAUNCH_ID,
        status: "finished",
        outputs: { result: { answer: 42 } },
      },
      content: [
        {
          type: "text",
          text: JSON.stringify({
            launchId: LAUNCH_ID,
            status: "finished",
            outputs: { result: { answer: 42 } },
          }),
        },
      ],
    });
    expect(httpDoubles.launches.insertOne.mock.calls[0][0]).toMatchObject({
      launchedBy: { _id: "owner-user" },
      comment: "MCP call (claude-code/2.0) from 203.0.113.7",
      calledVia: "mcp",
      options: { notify: false },
      launchRequest: { inputs: { text: "hello" } },
    });
    const metrics = await metricsText();
    expect(metrics).toContain(
      'piper_mcp_tool_calls_total{outcome="finished"} 1'
    );
    expect(metrics).toContain("piper_mcp_call_duration_seconds_count 1");
  });

  it("launches a Deploy listed on /mcp from its live copy", async () => {
    await startApp();
    seedVersion(deployFixture());
    finishLaunch();

    const { result } = await callTool({}, { path: "/mcp" });

    expect(result.structuredContent).toMatchObject({ status: "finished" });
    expect(httpDoubles.launches.insertOne).toHaveBeenCalledOnce();
  });

  it("answers the pipeline's error for a failed launch", async () => {
    await startApp();
    whenNodePlanned(() =>
      liveState.nodeFailed(
        LAUNCH_ID,
        "echo_node",
        "Upstream is down",
        { outcome: "exhausted" },
        null
      )
    );

    const { result } = await callTool({});

    expect(result).toEqual({
      isError: true,
      content: [
        { type: "text", text: `Launch ${LAUNCH_ID} failed: Upstream is down` },
      ],
    });
    expect(await metricsText()).toContain(
      'piper_mcp_tool_calls_total{outcome="failed"} 1'
    );
  });

  it("answers an error for an interrupted launch", async () => {
    await startApp();
    whenNodePlanned(() => liveState.interrupt(LAUNCH_ID, "user"));

    const { result } = await callTool({});

    expect(result).toEqual({
      isError: true,
      content: [{ type: "text", text: `Launch ${LAUNCH_ID} was interrupted` }],
    });
    expect(await metricsText()).toContain(
      'piper_mcp_tool_calls_total{outcome="interrupted"} 1'
    );
  });

  it("answers an error for a Deploy removed after the listing and starts nothing", async () => {
    await startApp();
    seedVersion(deployFixture());
    deployStore.live.delete("deploy:owner-user:summarizer");

    const { result } = await callTool({}, { path: "/mcp" });

    expect(result).toEqual({
      isError: true,
      content: [{ type: "text", text: "Deploy summarizer is not found" }],
    });
    expect(httpDoubles.launches.insertOne).not.toHaveBeenCalled();
    expect(await metricsText()).toContain(
      'piper_mcp_tool_calls_total{outcome="invalid"} 1'
    );
  });

  it("answers a bare internal error and counts it when the launch can't start", async () => {
    await startApp();
    httpDoubles.launches.insertOne.mockRejectedValue(
      new Error("Mongo is down")
    );

    const { response } = await callTool({});

    const { error } = messagesOf(response)[0];
    expect(error.code).toBe(-32603);
    expect(error.message).not.toContain("Mongo");
    expect(await metricsText()).toContain(
      'piper_mcp_tool_calls_total{outcome="error"} 1'
    );
  });

  it("answers the running launch once the call timeout passes", async () => {
    await startApp({ callTimeout: 100 });

    const { result } = await callTool({});

    expect(result.structuredContent).toEqual({
      launchId: LAUNCH_ID,
      status: "running",
    });
    expect(await liveState.interruptedAt(LAUNCH_ID)).toBeNull();
    expect(await metricsText()).toContain(
      'piper_mcp_tool_calls_total{outcome="timed_out"} 1'
    );
  });

  it("answers invalid arguments with an error and starts nothing", async () => {
    await startApp();

    const { result } = await callTool({ count: "five" });

    expect(result).toEqual({
      isError: true,
      content: [{ type: "text", text: "Input count must be an integer" }],
    });
    expect(httpDoubles.launches.insertOne).not.toHaveBeenCalled();
    expect(await metricsText()).toContain(
      'piper_mcp_tool_calls_total{outcome="invalid"} 1'
    );
  });

  it("answers the running launch at once with the blocked calls at their cap", async () => {
    await startApp({ maxBlocked: 0, callTimeout: 60_000 });

    const { result } = await callTool({});

    expect(result.structuredContent).toEqual({
      launchId: LAUNCH_ID,
      status: "running",
    });
    expect(httpDoubles.launches.insertOne).toHaveBeenCalledOnce();
    expect(await metricsText()).toContain(
      'piper_mcp_tool_calls_total{outcome="refused"} 1'
    );
  });

  it("sends the Nodes done as progress when the request has a progress token", async () => {
    await startApp();
    finishLaunch();

    const { result, notifications } = await callTool(
      {},
      { meta: { progressToken: "call-1" } }
    );

    expect(notifications).toEqual([
      {
        jsonrpc: "2.0",
        method: "notifications/progress",
        params: {
          progressToken: "call-1",
          progress: 0,
          total: 1,
          message: "0 of 1 nodes done",
        },
      },
      {
        jsonrpc: "2.0",
        method: "notifications/progress",
        params: {
          progressToken: "call-1",
          progress: 1,
          total: 1,
          message: "1 of 1 nodes done",
        },
      },
    ]);
    expect(result.structuredContent).toMatchObject({ status: "finished" });
  });

  it("sends no progress without a progress token", async () => {
    await startApp();
    finishLaunch();

    const { notifications } = await callTool({});

    expect(notifications).toEqual([]);
  });

  it("leaves the launch running when the request closes", async () => {
    await startApp({ callTimeout: 60_000 });

    const closed = callTool({}).catch((err: Error) => err);
    await vi.waitFor(() =>
      expect(httpDoubles.plans.rapid).toHaveBeenCalledOnce()
    );
    server.closeAllConnections();

    expect(await closed).toBeInstanceOf(Error);
    await vi.waitFor(async () =>
      expect(await metricsText()).toContain(
        'piper_mcp_tool_calls_total{outcome="disconnected"} 1'
      )
    );
    expect(await metricsText()).toContain("piper_mcp_blocked_calls 0");
    expect(await liveState.interruptedAt(LAUNCH_ID)).toBeNull();
    expect(httpDoubles.plans.interrupted).not.toHaveBeenCalled();
  });
});

// the SDK client's fetch, sent through Supertest: fast tests block fetch
async function fetchThroughAgent(url: string | URL, init: RequestInit = {}) {
  const method = (init.method ?? "GET").toLowerCase() as "get" | "post";
  let call = agent[method](new URL(url).pathname);
  new Headers(init.headers).forEach((value, name) => {
    call = call.set(name, value);
  });
  const response = await call
    .buffer(true)
    .parse((res, done) => {
      let text = "";
      res.on("data", (chunk: Buffer) => (text += chunk.toString()));
      res.on("end", () => done(null, text));
    })
    .send(init.body as string)
    .ok(() => true);
  const status = response.status;
  return new Response([202, 204].includes(status) ? null : response.body, {
    status,
    headers: response.headers as Record<string, string>,
  });
}

describe("MCP through the SDK client", () => {
  it("lists and calls a Deploy tool whose result matches its output schema", async () => {
    const { Client } = await import(
      "@modelcontextprotocol/sdk/client/index.js"
    );
    const { StreamableHTTPClientTransport } = await import(
      "@modelcontextprotocol/sdk/client/streamableHttp.js"
    );
    await startApp();
    storeLiveDeploy();
    finishLaunch();
    const client = new Client({ name: "test-agent", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL("http://mcp.test/mcp/owner-user/summarizer"),
        {
          fetch: fetchThroughAgent,
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        }
      )
    );

    const { tools } = await client.listTools();
    const result = await client.callTool({ name: "summarizer", arguments: {} });
    await client.close();

    expect(tools.map(({ name }) => name)).toEqual([
      "summarizer",
      ...LAUNCH_TOOLS,
    ]);
    expect(result.structuredContent).toEqual({
      launchId: LAUNCH_ID,
      status: "finished",
      outputs: { result: { answer: 42 } },
    });
  });
});

describe("MCP launch tools through the SDK client", () => {
  it("records the Deploy on the launch and reports it through get_launch, counted as answered", async () => {
    const { Client } = await import(
      "@modelcontextprotocol/sdk/client/index.js"
    );
    const { StreamableHTTPClientTransport } = await import(
      "@modelcontextprotocol/sdk/client/streamableHttp.js"
    );
    await startApp();
    storeLiveDeploy();
    finishLaunch();
    httpDoubles.launches.findOne.mockImplementation(async () => {
      const [[inserted]] = httpDoubles.launches.insertOne.mock.calls;
      return structuredClone(inserted);
    });
    const client = new Client({ name: "test-agent", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL("http://mcp.test/mcp/owner-user/summarizer"),
        {
          fetch: fetchThroughAgent,
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        }
      )
    );

    await client.callTool({ name: "summarizer", arguments: {} });
    // the SDK client checks structuredContent against the outputSchema
    const report = await client.callTool({
      name: "get_launch",
      arguments: { launchId: LAUNCH_ID },
    });
    const logs = await client.callTool({
      name: "get_launch_logs",
      arguments: { launchId: LAUNCH_ID },
    });
    await client.close();

    expect(httpDoubles.launches.insertOne).toHaveBeenCalledWith(
      expect.objectContaining({
        deploy: { prefix: "owner-user", slug: "summarizer" },
      })
    );
    expect(report.structuredContent).toMatchObject({
      launchId: LAUNCH_ID,
      status: "finished",
      outputs: { result: { answer: 42 } },
      progress: { done: 1, total: 1 },
    });
    expect(logs.structuredContent).toMatchObject({ available: true });
    expect(await metricsText()).toContain(
      'piper_mcp_tool_calls_total{outcome="answered"} 2'
    );
  });
});

describe("MCP health probes", () => {
  const mongoDown: Check = {
    name: "mongo",
    run: () => Promise.reject(new Error("connection refused")),
  };
  const redisUp: Check = { name: "redis", run: () => Promise.resolve() };

  it.each(["/livez", "/health"])(
    "answers %s 200 without a token while a dependency is down",
    async (path) => {
      await startApp({}, { ready: [mongoDown, redisUp] });

      const response = await agent.get(path);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: "ok", checks: {} });
      expect(response.headers["cache-control"]).toBe("no-store");
    }
  );

  it("answers /readyz 503 naming the failed dependency, not why", async () => {
    await startApp({}, { ready: [mongoDown, redisUp] });

    const response = await agent.get("/readyz");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: "fail",
      checks: { shutdown: "ok", mongo: "fail", redis: "ok" },
    });
    expect(response.text).not.toContain("refused");
  });

  it("answers /readyz 503 once shutting down, /livez still 200", async () => {
    await startApp({}, { ready: [redisUp] });
    const { markShuttingDown } = await import("packages/health");

    markShuttingDown();
    const ready = await agent.get("/readyz");
    const live = await agent.get("/livez");

    expect(ready.status).toBe(503);
    expect(ready.body.checks).toEqual({ shutdown: "fail", redis: "ok" });
    expect(live.status).toBe(200);
  });
});
