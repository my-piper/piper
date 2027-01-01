import { history, httpDoubles, liveState } from "../../helpers/http-boundaries";
import { httpScenario } from "../../helpers/http-scenario";
import { httpUserFixture } from "../../fixtures/http";
import { pipelineFixture } from "../../fixtures/pipeline";
import { toInstance } from "utils/transform";
import { Deploy } from "models/deploy";
import { Launch } from "models/launch";
import { User } from "models/user";
import { BlockedCalls } from "packages/mcp/blocked-calls";
import { EXPIRED_ERROR } from "packages/mcp/launch-report";
import { launchToolsOf } from "packages/mcp/launch-tools";
import type { CallContext } from "packages/mcp/tools";
import { beforeEach, describe, expect, it, vi } from "vitest";

const LAUNCHED_AT = new Date("2026-11-30T10:00:00.000Z");

const owner = toInstance(httpUserFixture("owner-user"), User);
const other = toInstance(httpUserFixture("other-user"), User);
const admin = toInstance(httpUserFixture("admin-user", ["admin"]), User);

function deployFixture(changes: object = {}) {
  return toInstance(
    {
      _id: "owner-user/summarizer",
      prefix: "owner-user",
      slug: "summarizer",
      project: {
        _id: "project-http",
        title: "Summarizer",
        createdBy: { _id: "owner-user" },
      },
      pipeline: pipelineFixture(),
      ...changes,
    },
    Deploy
  );
}

// a Launch document as the launches collection keeps it
function launchDocument(_id: string, changes: object = {}) {
  return {
    _id,
    launchedAt: LAUNCHED_AT,
    launchedBy: { _id: "other-user" },
    project: {
      _id: "project-http",
      title: "Summarizer",
      createdBy: { _id: "owner-user" },
    },
    deploy: { prefix: "owner-user", slug: "summarizer" },
    parent: null,
    errors: [],
    outputs: { result: { type: "json", title: "Result" } },
    cursor: `01JDEPLOYCURSOR${_id.padStart(11, "0")}`.slice(0, 26),
    ...changes,
  };
}

function storeLaunch<T extends { _id: string }>(document: T): T {
  history.seed(document);
  return document;
}

// stores Launches launched one before the other, the newest first
function storeNewestFirst(...documents: ReturnType<typeof launchDocument>[]) {
  const launches = documents.map((document, i) => ({
    ...document,
    launchedAt: new Date(LAUNCHED_AT.getTime() - i * 1000),
    cursor: `01JDEPLOYCURSOR${String(99 - i).padStart(11, "0")}`,
  }));
  // stored oldest first, so a list has to order them
  history.seed(...[...launches].reverse());
  return launches;
}

function idsOf(result: { structuredContent?: unknown }) {
  const { launches } = result.structuredContent as {
    launches: { launchId: string }[];
  };
  return launches.map(({ launchId }) => launchId);
}

// the live state of a stored Launch, as launching it writes it
async function goLive(document: Record<string, unknown>) {
  const launch = toInstance(
    { ...document, pipeline: pipelineFixture(), startedAt: LAUNCHED_AT },
    Launch
  );
  await liveState.create(launch, []);
  return launch;
}

async function finish(launch: Launch) {
  await liveState.nodeCompleted(
    launch,
    "echo_node",
    {
      processed: true,
      pipelineOutputs: { result: '{"answer":42}' },
    },
    null
  );
}

function context(user: User, changes: Partial<CallContext> = {}): CallContext {
  return {
    user,
    caller: { ip: "203.0.113.5" },
    wait: { timeout: 2_000, interval: 10, blocked: new BlockedCalls(10) },
    ...changes,
  };
}

async function callTool(
  name: string,
  args: object,
  { user = other, deploy }: { user?: User; deploy?: Deploy } = {},
  changes: Partial<CallContext> = {}
) {
  const tool = launchToolsOf(user, deploy).find(
    ({ definition }) => definition.name === name
  );
  return tool.call(args, context(user, changes));
}

function textOf(result: { content: { text: string }[] }) {
  return result.content[0].text;
}

beforeEach(() => {
  httpScenario();
});

describe("launch tool definitions", () => {
  it("offers four tools with schemas, annotating only interrupt_launch as destructive", () => {
    const tools = launchToolsOf(owner).map(({ definition }) => definition);

    expect(
      tools.map(({ name, annotations }) => ({ name, annotations }))
    ).toEqual([
      {
        name: "list_launches",
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      {
        name: "get_launch",
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      {
        name: "interrupt_launch",
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      {
        name: "get_launch_logs",
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
    ]);
    expect(tools.map(({ inputSchema }) => inputSchema.required)).toEqual([
      undefined,
      ["launchId"],
      ["launchId"],
      ["launchId"],
    ]);
    expect(
      tools.every(({ outputSchema }) => outputSchema.type === "object")
    ).toBe(true);
  });
});

describe("get_launch", () => {
  it("reports a finished live launch with its outputs and progress", async () => {
    const launch = await goLive(storeLaunch(launchDocument("launch-1")));
    await finish(launch);

    const call = await callTool("get_launch", { launchId: "launch-1" });

    expect(call.outcome).toBe("answered");
    expect(call.result.structuredContent).toEqual({
      launchId: "launch-1",
      status: "finished",
      outputs: { result: { answer: 42 } },
      progress: {
        done: 1,
        total: 1,
        nodes: [{ node: "echo_node", state: "done" }],
      },
    });
    expect(JSON.parse(textOf(call.result))).toEqual(
      call.result.structuredContent
    );
  });

  it("reports the error of a failed launch as a result, not an error", async () => {
    await goLive(storeLaunch(launchDocument("launch-1")));
    await liveState.nodeFailed(
      "launch-1",
      "echo_node",
      "Upstream is down",
      { outcome: "exhausted" },
      null
    );

    const call = await callTool("get_launch", { launchId: "launch-1" });

    expect(call.result.isError).toBeUndefined();
    expect(call.result.structuredContent).toMatchObject({
      status: "failed",
      error: "Upstream is down",
    });
  });

  it("reports the cause of a failed child, not its key and id", async () => {
    await goLive(storeLaunch(launchDocument("launch-1")));
    await liveState.nodeFailed(
      "launch-1",
      "echo_node",
      "Child launch nested_1 (0b854b8638) failed: Execution timeout",
      { outcome: "fatal", child: "0b854b8638", cause: "Execution timeout" },
      null
    );

    const call = await callTool("get_launch", { launchId: "launch-1" });

    expect(call.result.structuredContent).toMatchObject({
      status: "failed",
      error: "Execution timeout",
    });
  });

  it("waits through waitSeconds and sends the progress", async () => {
    vi.useRealTimers();
    const launch = await goLive(storeLaunch(launchDocument("launch-1")));
    setTimeout(() => void finish(launch), 50);
    const onProgress = vi.fn();
    const blocked = new BlockedCalls(10);

    const call = await callTool(
      "get_launch",
      { launchId: "launch-1", waitSeconds: 1 },
      {},
      { onProgress, wait: { timeout: 2_000, interval: 10, blocked } }
    );

    expect(call.outcome).toBe("finished");
    expect(call.result.structuredContent).toMatchObject({ status: "finished" });
    expect(onProgress).toHaveBeenLastCalledWith(
      expect.objectContaining({ done: 1, total: 1 })
    );
    expect(blocked.size).toBe(0);
  });

  it("caps waitSeconds by the call timeout and answers the running launch", async () => {
    vi.useRealTimers();
    await goLive(storeLaunch(launchDocument("launch-1")));
    const started = Date.now();

    const call = await callTool(
      "get_launch",
      { launchId: "launch-1", waitSeconds: 600 },
      {},
      {
        wait: { timeout: 100, interval: 10, blocked: new BlockedCalls(10) },
      }
    );

    expect(call.outcome).toBe("timed_out");
    expect(call.result.structuredContent).toMatchObject({ status: "running" });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("answers at once without waiting when the blocked calls are at their cap", async () => {
    await goLive(storeLaunch(launchDocument("launch-1")));

    const call = await callTool(
      "get_launch",
      { launchId: "launch-1", waitSeconds: 60 },
      {},
      { wait: { timeout: 2_000, interval: 10, blocked: new BlockedCalls(0) } }
    );

    expect(call.outcome).toBe("refused");
    expect(call.result.structuredContent).toMatchObject({ status: "running" });
  });

  it.each([
    {
      name: "a document with every output filled",
      changes: {
        outputs: {
          result: {
            type: "json",
            title: "Result",
            filledAt: LAUNCHED_AT,
            data: { value: { answer: 42 } },
          },
        },
      },
      expected: {
        status: "finished",
        outputs: { result: { answer: 42 } },
      },
    },
    {
      name: "audio and archive outputs as their URLs (#910)",
      changes: {
        outputs: {
          voice: {
            type: "audio",
            title: "Voice",
            filledAt: LAUNCHED_AT,
            data: { format: "mp3", url: "https://s3/outputs/voice.mp3" },
          },
          bundle: {
            type: "archive",
            title: "Bundle",
            filledAt: LAUNCHED_AT,
            data: { url: "https://s3/outputs/bundle" },
          },
        },
      },
      expected: {
        status: "finished",
        outputs: {
          voice: "https://s3/outputs/voice.mp3",
          bundle: "https://s3/outputs/bundle",
        },
      },
    },
    {
      name: "stored errors",
      changes: { errors: ["Fatal: no key", "Then this"] },
      expected: { status: "failed", error: "Fatal: no key\nThen this" },
    },
    {
      name: "stored child errors, without their keys and ids",
      changes: {
        errors: [
          "Child launch nested_1 (0b854b8638) failed: Execution timeout",
          "Child launch other (c0ffee) failed: Execution timeout",
        ],
      },
      expected: { status: "failed", error: "Execution timeout" },
    },
    {
      name: "the recorded cause of a nested child",
      changes: {
        errors: [
          "Child launch nested_1 (0b854b8638) failed: Child launch inner (a1b2) failed: Execution timeout",
        ],
        failures: [
          {
            node: "echo_node",
            message:
              "Child launch nested_1 (0b854b8638) failed: Child launch inner (a1b2) failed: Execution timeout",
            child: "0b854b8638",
            cause: "Deep cause",
          },
        ],
      },
      expected: { status: "failed", error: "Deep cause" },
    },
    {
      // interrupted before causes were kept
      name: "an interrupted launch run",
      changes: { status: "interrupted" },
      expected: { status: "interrupted" },
    },
    {
      name: "an interrupted launch run, with why",
      changes: { status: "interrupted", interruptCause: "caller_ended" },
      expected: { status: "interrupted", interruptCause: "caller_ended" },
    },
    {
      name: "a done launch run, the outputs it kept",
      changes: { status: "done" },
      expected: { status: "finished", outputs: {} },
    },
    {
      name: "neither a run nor filled outputs",
      changes: {},
      expected: { status: "failed", error: EXPIRED_ERROR },
    },
  ])(
    "falls back to the stored launch once its live state expired: $name",
    async ({ changes, expected }) => {
      storeLaunch(launchDocument("launch-1", changes));

      const call = await callTool("get_launch", {
        launchId: "launch-1",
        waitSeconds: 5,
      });

      expect(call.result.isError).toBeUndefined();
      expect(call.result.structuredContent).toEqual({
        launchId: "launch-1",
        ...expected,
      });
    }
  );

  it.each([
    { args: {}, text: "launchId must be a launch ID" },
    { args: { launchId: "<b>" }, text: "launchId must be a launch ID" },
    {
      args: { launchId: "launch-1", waitSeconds: -1 },
      text: "waitSeconds must be a number of at least 0",
    },
    {
      args: { launchId: "launch-1", extra: 1 },
      text: "Unknown argument extra",
    },
  ])(
    "answers invalid arguments $args with an error",
    async ({ args, text }) => {
      const call = await callTool("get_launch", args);

      expect(call).toEqual({
        outcome: "invalid",
        result: { isError: true, content: [{ type: "text", text }] },
      });
    }
  );
});

describe("launch visibility", () => {
  it.each([
    {
      rule: "the launcher on /mcp",
      user: other,
      deploy: undefined,
      visible: true,
    },
    {
      rule: "the Project owner on /mcp",
      user: owner,
      deploy: undefined,
      visible: true,
    },
    {
      rule: "the launcher on the launch's Deploy URL",
      user: other,
      deploy: deployFixture(),
      visible: true,
    },
    {
      rule: "the Project owner on the Deploy URL, not the launcher",
      user: owner,
      deploy: deployFixture(),
      visible: false,
    },
    {
      rule: "an admin on the Deploy URL, not the launcher",
      user: admin,
      deploy: deployFixture(),
      visible: false,
    },
    {
      rule: "the launcher on another Deploy's URL",
      user: other,
      deploy: deployFixture({ _id: "owner-user/other", slug: "other" }),
      visible: false,
    },
  ])(
    "lets $rule reach a launch: $visible",
    async ({ user, deploy, visible }) => {
      storeLaunch(launchDocument("launch-1"));

      const call = await callTool(
        "get_launch",
        { launchId: "launch-1" },
        { user, deploy }
      );

      expect(call.result.isError).toBe(visible ? undefined : true);
      expect(call.outcome).toBe(visible ? "answered" : "invalid");
    }
  );

  it("hides a launch without a recorded Deploy on a Deploy URL", async () => {
    storeLaunch(launchDocument("launch-1", { deploy: undefined }));

    const call = await callTool(
      "get_launch",
      { launchId: "launch-1" },
      { deploy: deployFixture() }
    );

    expect(textOf(call.result)).toBe("Launch launch-1 is not found");
  });

  it("answers a launch the access rule refuses like a missing one", async () => {
    storeLaunch(
      launchDocument("launch-1", {
        launchedBy: { _id: "someone-else" },
        project: { _id: "project-http", createdBy: { _id: "someone-else" } },
      })
    );
    httpDoubles.projects.findOne.mockResolvedValue({
      _id: "project-http",
      createdBy: { _id: "someone-else" },
    });

    const [refused, missing] = await Promise.all([
      callTool("get_launch", { launchId: "launch-1" }),
      callTool("get_launch", { launchId: "launch-2" }),
    ]);

    expect(textOf(refused.result)).toBe("Launch launch-1 is not found");
    expect(textOf(missing.result)).toBe("Launch launch-2 is not found");
  });
});

describe("list_launches", () => {
  it("lists visible top-level launches newest first with their status", async () => {
    const [live] = storeNewestFirst(
      launchDocument("launch-1", {
        comment: "MCP call (agent) from 1.2.3.4",
        environment: { scope: { SECRET: { value: "encrypted" } } },
      }),
      launchDocument("launch-2", { deploy: undefined, errors: ["Broke"] }),
      launchDocument("child-1", { parent: "launch-1" }),
      launchDocument("hidden", {
        launchedBy: { _id: "someone-else" },
        project: { _id: "project-else", createdBy: { _id: "someone-else" } },
      })
    );
    await finish(await goLive(live));

    const call = await callTool("list_launches", {}, { user: owner });

    expect(call.outcome).toBe("answered");
    expect(call.result.structuredContent).toEqual({
      launches: [
        {
          launchId: "launch-1",
          status: "finished",
          launchedAt: LAUNCHED_AT.toISOString(),
          deploy: "owner-user/summarizer",
          project: "Summarizer",
          comment: "MCP call (agent) from 1.2.3.4",
        },
        {
          launchId: "launch-2",
          status: "failed",
          launchedAt: "2026-11-30T09:59:59.000Z",
          project: "Summarizer",
        },
      ],
    });
  });

  it("lists 20 launches by default", async () => {
    const stored = storeNewestFirst(
      ...Array.from({ length: 21 }, (_, i) => launchDocument(`launch-${i}`))
    );

    const call = await callTool("list_launches", {});

    expect(idsOf(call.result)).toEqual(
      stored.slice(0, 20).map(({ _id }) => _id)
    );
    expect(call.result.structuredContent).toMatchObject({
      nextCursor: stored[19].cursor,
    });
  });

  it("filters by a Deploy on /mcp", async () => {
    const deploy = { prefix: null, slug: "summarizer" };
    storeNewestFirst(
      launchDocument("prefixed"),
      launchDocument("other", { deploy: { prefix: null, slug: "other" } }),
      launchDocument("none", { deploy: undefined }),
      ...[1, 2, 3, 4, 5, 6].map((n) => launchDocument(`found-${n}`, { deploy }))
    );

    const call = await callTool("list_launches", {
      deploy: "summarizer",
      limit: 5,
    });

    expect(idsOf(call.result)).toEqual(
      [1, 2, 3, 4, 5].map((n) => `found-${n}`)
    );
  });

  it("lists only the caller's own launches of the Deploy on its URL", async () => {
    const own = { launchedBy: { _id: "owner-user" } };
    const [newer] = storeNewestFirst(
      launchDocument("newer", own),
      launchDocument("own", own),
      launchDocument("of-other-user"),
      launchDocument("of-other-deploy", {
        ...own,
        deploy: { prefix: "owner-user", slug: "other" },
      })
    );

    const call = await callTool(
      "list_launches",
      { cursor: newer.cursor },
      { user: owner, deploy: deployFixture() }
    );

    expect(idsOf(call.result)).toEqual(["own"]);
  });

  it("lists nothing for another Deploy on a Deploy URL", async () => {
    storeNewestFirst(
      launchDocument("launch-1"),
      launchDocument("launch-2", {
        deploy: { prefix: "owner-user", slug: "other" },
      })
    );

    const call = await callTool(
      "list_launches",
      { deploy: "owner-user/other" },
      { deploy: deployFixture() }
    );

    expect(call.result.structuredContent).toEqual({ launches: [] });
  });

  it("reads further pages to fill a status filter and hands back a cursor", async () => {
    const stored = storeNewestFirst(
      launchDocument("a1", { errors: ["x"] }),
      launchDocument("a2", { status: "done" }),
      launchDocument("a3", { status: "done" }),
      launchDocument("a4", { errors: ["y"] }),
      launchDocument("a5", { errors: ["older"] })
    );

    const call = await callTool("list_launches", {
      status: "failed",
      limit: 2,
    });

    expect(idsOf(call.result)).toEqual(["a1", "a4"]);
    expect(call.result.structuredContent).toMatchObject({
      nextCursor: stored[3].cursor,
    });
  });

  it.each([
    { read: ["a1", "a2"], more: false },
    { read: ["a1", "a2", "a3"], more: true },
  ])(
    "hands back a cursor only while an older launch is left: $read",
    async ({ read, more }) => {
      const stored = storeNewestFirst(
        ...read.map((id) => launchDocument(id, { errors: ["x"] }))
      );

      const call = await callTool("list_launches", { limit: 2 });

      expect(call.result.structuredContent).toEqual({
        launches: [
          expect.objectContaining({ launchId: "a1" }),
          expect.objectContaining({ launchId: "a2" }),
        ],
        ...(more && { nextCursor: stored[1].cursor }),
      });
    }
  );

  it("reads a whole page's ended statuses in one query", async () => {
    storeNewestFirst(
      launchDocument("a1"),
      launchDocument("a2", { status: "interrupted" })
    );
    const readMany = vi.spyOn(history, "readMany");

    const call = await callTool("list_launches", { status: "interrupted" });

    expect(call.result.structuredContent).toMatchObject({
      launches: [{ launchId: "a2", status: "interrupted" }],
    });
    expect(readMany).toHaveBeenCalledExactlyOnceWith(
      ["a1", "a2"],
      expect.anything()
    );
  });

  it.each([
    {
      args: { status: "done" },
      text: "status must be one of running, finished, failed, interrupted",
    },
    { args: { limit: 51 }, text: "limit must be an integer from 1 to 50" },
    {
      args: { cursor: "nope" },
      text: "cursor must be a nextCursor of list_launches",
    },
    {
      args: { deploy: "a/b/c" },
      text: 'deploy must be "<prefix>/<slug>" or "<slug>"',
    },
  ])(
    "answers invalid arguments $args with an error",
    async ({ args, text }) => {
      const call = await callTool("list_launches", args);

      expect(call.outcome).toBe("invalid");
      expect(textOf(call.result)).toBe(text);
    }
  );
});

describe("interrupt_launch", () => {
  it("interrupts a running launch and its child launches", async () => {
    await goLive(storeLaunch(launchDocument("launch-1")));
    storeLaunch(launchDocument("child-1", { parent: "launch-1" }));

    const call = await callTool("interrupt_launch", { launchId: "launch-1" });

    expect(call.outcome).toBe("answered");
    expect(call.result.structuredContent).toMatchObject({
      launchId: "launch-1",
      status: "interrupted",
      interruptCause: "agent",
    });
    expect(await liveState.interruptedAt("launch-1")).not.toBeNull();
    expect(await liveState.interruptedAt("child-1")).not.toBeNull();
    expect(await liveState.interruptCause("launch-1")).toBe("agent");
    expect(await liveState.interruptCause("child-1")).toBe(
      "parent_interrupted"
    );
    expect(httpDoubles.plans.interrupted).toHaveBeenCalledWith({
      launch: "launch-1",
    });
  });

  it("leaves a finished launch as it is", async () => {
    const launch = await goLive(storeLaunch(launchDocument("launch-1")));
    await finish(launch);

    const call = await callTool("interrupt_launch", { launchId: "launch-1" });

    expect(call.result.structuredContent).toMatchObject({ status: "finished" });
    expect(await liveState.interruptedAt("launch-1")).toBeNull();
  });

  it("checks edit access before anything is touched", async () => {
    await goLive(storeLaunch(launchDocument("launch-1")));

    const call = await callTool(
      "interrupt_launch",
      { launchId: "launch-1" },
      { user: owner, deploy: deployFixture() }
    );

    expect(textOf(call.result)).toBe("Launch launch-1 is not found");
    expect(await liveState.interruptedAt("launch-1")).toBeNull();
    expect(httpDoubles.plans.interrupted).not.toHaveBeenCalled();
  });
});

describe("get_launch_logs", () => {
  it("answers the latest lines up to the limit", async () => {
    await goLive(storeLaunch(launchDocument("launch-1")));
    await liveState.appendLogs(
      "launch-1",
      "echo_node",
      [1, 2, 3].map((n) => ({
        ts: n,
        level: "info",
        message: `line ${n}`,
        attempt: 1,
      }))
    );

    const call = await callTool("get_launch_logs", {
      launchId: "launch-1",
      limit: 2,
    });

    expect(call.outcome).toBe("answered");
    expect(call.result.structuredContent).toEqual({
      launchId: "launch-1",
      available: true,
      lines: [
        {
          node: "echo_node",
          ts: 2,
          level: "info",
          message: "line 2",
          attempt: 1,
        },
        {
          node: "echo_node",
          ts: 3,
          level: "info",
          message: "line 3",
          attempt: 1,
        },
      ],
      omitted: 1,
    });
  });

  it("says the logs are gone once the live state expired", async () => {
    storeLaunch(launchDocument("launch-1"));

    const call = await callTool("get_launch_logs", { launchId: "launch-1" });

    expect(call.result.structuredContent).toEqual({
      launchId: "launch-1",
      available: false,
      lines: [],
      omitted: 0,
    });
  });

  it("hides the logs of a launch the endpoint doesn't reach", async () => {
    await goLive(storeLaunch(launchDocument("launch-1")));

    const call = await callTool(
      "get_launch_logs",
      { launchId: "launch-1" },
      { user: owner, deploy: deployFixture() }
    );

    expect(call.outcome).toBe("invalid");
    expect(textOf(call.result)).toBe("Launch launch-1 is not found");
  });
});
