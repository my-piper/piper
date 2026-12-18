import { toPlain } from "utils/transform";
import { DataError, NotFoundError } from "types/errors";
import isPlainObject from "lodash/isPlainObject";
import { Deploy } from "models/deploy";
import { INTERRUPT_CAUSES } from "models/interrupt-cause";
import { Launch } from "models/launch";
import { User } from "models/user";
import { interrupt } from "packages/launches/launching";
import { listLaunches } from "packages/launches/list-launches";
import { waitForLaunch } from "packages/launches/wait-for-launch";
import { readLaunchLogs } from "packages/nodes/node-logs";
import { deployAddress, findLaunch } from "./launch-access";
import {
  LAUNCH_STATUSES,
  LaunchReport,
  LaunchStatus,
  liveReport,
  reportsOf,
} from "./launch-report";
import { errorResult } from "./tool-result";
import type { CallContext, CallOutcome, McpTool, ToolCall } from "./tools";
import {
  JsonSchema,
  ObjectSchema,
  ToolAnnotations,
  ToolDefinition,
  ToolResult,
} from "./types";

/** The page size of `list_launches` when the call names none, and its cap. */
export const LIST_LIMIT = { default: 20, max: 50 };

/** How many pages `list_launches` reads at most to fill a status filter. */
export const LIST_PAGES = 3;

/** The log lines `get_launch_logs` answers when the call names none, and its cap. */
export const LOGS_LIMIT = { default: 100, max: 1000 };

const LAUNCH_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CURSOR = /^[A-Za-z0-9]{26}$/;
const DEPLOY_ADDRESS =
  /^(?:([A-Za-z0-9_.-]{1,128})\/)?([A-Za-z0-9_.-]{1,128})$/;

/** Launch tools only read or change Piper's own launches. */
const READ_ONLY: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };

// ----- arguments

type Args = Record<string, unknown>;

function argsOf(args: unknown, names: string[]): Args {
  if (args === undefined || args === null) {
    return {};
  }
  if (!isPlainObject(args)) {
    throw new DataError("Tool arguments must be an object");
  }
  for (const name of Object.keys(args as Args)) {
    if (!names.includes(name)) {
      throw new DataError(`Unknown argument ${name}`);
    }
  }
  return args as Args;
}

function launchIdOf({ launchId }: Args): string {
  if (typeof launchId !== "string" || !LAUNCH_ID.test(launchId)) {
    throw new DataError("launchId must be a launch ID");
  }
  return launchId;
}

function stringOf(args: Args, name: string): string | undefined {
  const value = args[name];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new DataError(`${name} must be a string`);
  }
  return value;
}

function integerOf(
  args: Args,
  name: string,
  { default: fallback, max }: { default: number; max: number }
): number {
  const value = args[name];
  if (value === undefined || value === null) {
    return fallback;
  }
  if (
    !Number.isInteger(value) ||
    (value as number) < 1 ||
    (value as number) > max
  ) {
    throw new DataError(`${name} must be an integer from 1 to ${max}`);
  }
  return value as number;
}

// ----- results

function jsonResult(content: object): ToolResult {
  const structured = { ...content } as Record<string, unknown>;
  return {
    structuredContent: structured,
    content: [{ type: "text", text: JSON.stringify(structured) }],
  };
}

// a waited call ends as the launch it waited for; a running one stopped waiting
const WAITED: Record<LaunchStatus, CallOutcome> = {
  finished: "finished",
  failed: "failed",
  interrupted: "interrupted",
  running: "timed_out",
};

// ----- schemas

const LAUNCH_ID_SCHEMA: JsonSchema = {
  type: "string",
  description: "The launch's ID, as a Deploy tool or list_launches answers it",
};

const PROGRESS_SCHEMA: JsonSchema = {
  type: "object",
  description:
    "Nodes done out of all of them; absent once the live state expired",
  properties: {
    done: { type: "integer" },
    total: { type: "integer" },
    nodes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          node: { type: "string" },
          state: { type: "string" },
          processed: { type: "number" },
          total: { type: "number" },
        },
        required: ["node"],
      },
    },
  },
  required: ["done", "total", "nodes"],
};

const REPORT_SCHEMA: ObjectSchema = {
  type: "object",
  properties: {
    launchId: { type: "string" },
    status: { type: "string", enum: [...LAUNCH_STATUSES] },
    outputs: {
      type: "object",
      description: "The pipeline outputs, once the launch finished",
      properties: {},
    },
    error: { type: "string", description: "Why the launch failed" },
    interruptCause: {
      type: "string",
      enum: [...INTERRUPT_CAUSES],
      description:
        "Why the launch was interrupted, when that is known: a user or an " +
        "agent stopped it, or, for a child launch, the node that started it " +
        "ended without it (caller_ended), its parent failed, was interrupted " +
        "or finished, a sibling child launch failed, or it could not start",
    },
    progress: PROGRESS_SCHEMA,
  },
  required: ["launchId", "status"],
};

// ----- tools

type LaunchToolCall = (args: Args, context: CallContext) => Promise<ToolCall>;

/**
 * A launch tool: invalid arguments and a launch the endpoint doesn't reach
 * answer an error result and count as `invalid`.
 */
function launchTool(
  definition: ToolDefinition,
  names: string[],
  call: LaunchToolCall
): McpTool {
  return {
    definition,
    call: async (args, context) => {
      try {
        return await call(argsOf(args, names), context);
      } catch (err) {
        if (err instanceof DataError || err instanceof NotFoundError) {
          return { outcome: "invalid", result: errorResult(err.message) };
        }
        throw err;
      }
    },
  };
}

async function reportOf(launch: Launch): Promise<LaunchReport> {
  const [report] = await reportsOf([launch]);
  return report;
}

/** The list item of a Launch. */
function itemOf(launch: Launch, { status }: LaunchReport) {
  const { deploy, project, comment } = launch;
  return {
    launchId: launch._id,
    status,
    launchedAt: launch.launchedAt?.toISOString(),
    ...(deploy && {
      deploy: deploy.prefix ? `${deploy.prefix}/${deploy.slug}` : deploy.slug,
    }),
    ...(project?.title && { project: project.title }),
    ...(comment && { comment }),
  };
}

function listLaunchesTool(user: User, deploy?: Deploy): McpTool {
  const definition: ToolDefinition = {
    name: "list_launches",
    title: "List launches",
    description: deploy
      ? "Lists your launches of this Deploy, newest first, with their status."
      : "Lists the Piper launches you may see, newest first, with their " +
        "status. Pass nextCursor back as cursor for the next page.",
    inputSchema: {
      type: "object",
      properties: {
        deploy: {
          type: "string",
          description:
            'Only launches of this Deploy: "<prefix>/<slug>" or "<slug>"',
        },
        status: {
          type: "string",
          enum: [...LAUNCH_STATUSES],
          description: "Only launches in this status",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: LIST_LIMIT.max,
          default: LIST_LIMIT.default,
        },
        cursor: {
          type: "string",
          description: "The nextCursor of the previous page",
        },
      },
    },
    outputSchema: {
      type: "object",
      properties: {
        launches: {
          type: "array",
          items: {
            type: "object",
            properties: {
              launchId: { type: "string" },
              status: { type: "string", enum: [...LAUNCH_STATUSES] },
              launchedAt: { type: "string", format: "date-time" },
              deploy: { type: "string" },
              project: { type: "string" },
              comment: { type: "string" },
            },
            required: ["launchId", "status"],
          },
        },
        nextCursor: { type: "string" },
      },
      required: ["launches"],
    },
    annotations: { ...READ_ONLY },
  };

  return launchTool(
    definition,
    ["deploy", "status", "limit", "cursor"],
    async (args) => {
      const limit = integerOf(args, "limit", LIST_LIMIT);
      const status = stringOf(args, "status");
      if (
        status !== undefined &&
        !(LAUNCH_STATUSES as readonly string[]).includes(status)
      ) {
        throw new DataError(
          `status must be one of ${LAUNCH_STATUSES.join(", ")}`
        );
      }
      let cursor = stringOf(args, "cursor");
      if (cursor !== undefined && !CURSOR.test(cursor)) {
        throw new DataError("cursor must be a nextCursor of list_launches");
      }
      const named = stringOf(args, "deploy");
      const address = named?.match(DEPLOY_ADDRESS);
      if (named !== undefined && !address) {
        throw new DataError('deploy must be "<prefix>/<slug>" or "<slug>"');
      }
      const filter = address
        ? deployAddress({ prefix: address[1], slug: address[2] })
        : undefined;

      // a per-Deploy URL reaches only the caller's own launches of its Deploy
      const scope = deploy
        ? { deploy: deployAddress(deploy), launchedBy: user._id }
        : filter
          ? { deploy: filter }
          : {};
      if (
        deploy &&
        filter &&
        (filter.prefix !== scope.deploy.prefix ||
          filter.slug !== scope.deploy.slug)
      ) {
        return { outcome: "answered", result: jsonResult({ launches: [] }) };
      }

      const found: { item: ReturnType<typeof itemOf>; cursor: string }[] = [];
      let more = false;
      for (let page = 0; page < (status ? LIST_PAGES : 1); page++) {
        // one launch more than a page tells whether an older one is left
        const read = await listLaunches(user, {
          ...scope,
          parent: "null",
          cursor,
          limit: limit + 1,
        });
        more = read.length > limit;
        const launches = read.slice(0, limit);
        const reports = await reportsOf(launches);
        launches.forEach((launch, i) => {
          if (!status || reports[i].status === status) {
            found.push({
              item: itemOf(launch, reports[i]),
              cursor: launch.cursor,
            });
          }
        });
        cursor = launches.at(-1)?.cursor ?? cursor;
        if (!more || found.length >= limit) {
          break;
        }
      }

      // after the last launch answered when the page overflowed, else after
      // the last launch read while an older one is left
      const nextCursor =
        found.length > limit
          ? found[limit - 1].cursor
          : more
            ? cursor
            : undefined;
      return {
        outcome: "answered",
        result: jsonResult({
          launches: found.slice(0, limit).map(({ item }) => item),
          ...(nextCursor && { nextCursor }),
        }),
      };
    }
  );
}

function getLaunchTool(user: User, deploy?: Deploy): McpTool {
  const definition: ToolDefinition = {
    name: "get_launch",
    title: "Get launch",
    description:
      "Reports a launch: its status, its outputs once finished, the error once " +
      "failed and each node's progress. With waitSeconds it waits up to that " +
      "long for the launch to end.",
    inputSchema: {
      type: "object",
      properties: {
        launchId: LAUNCH_ID_SCHEMA,
        waitSeconds: {
          type: "number",
          minimum: 0,
          description:
            "How long to wait for the launch to end; capped by the server's call timeout",
        },
      },
      required: ["launchId"],
    },
    outputSchema: REPORT_SCHEMA,
    annotations: { ...READ_ONLY },
  };

  return launchTool(
    definition,
    ["launchId", "waitSeconds"],
    async (args, { signal, onProgress, wait }) => {
      const launchId = launchIdOf(args);
      const { waitSeconds } = args;
      if (
        waitSeconds !== undefined &&
        waitSeconds !== null &&
        !(Number.isFinite(waitSeconds) && (waitSeconds as number) >= 0)
      ) {
        throw new DataError("waitSeconds must be a number of at least 0");
      }
      const launch = await findLaunch(user, deploy, launchId, "view");

      const timeout = Math.min(
        Math.round(((waitSeconds as number) || 0) * 1000),
        wait.timeout
      );
      if (timeout <= 0) {
        return {
          outcome: "answered",
          result: jsonResult(await reportOf(launch)),
        };
      }
      if (!wait.blocked.tryEnter()) {
        return {
          outcome: "refused",
          result: jsonResult(await reportOf(launch)),
        };
      }
      try {
        const waited = await waitForLaunch(launchId, {
          timeout,
          interval: wait.interval,
          signal,
          onProgress,
        });
        const report = liveReport(launch, waited);
        return { outcome: WAITED[report.status], result: jsonResult(report) };
      } catch (err) {
        if (signal?.aborted) {
          // nobody reads this answer
          return {
            outcome: "disconnected",
            result: jsonResult({ launchId, status: "running" }),
          };
        }
        if (err instanceof NotFoundError) {
          // the live state expired before or while the call waited
          const report = await reportOf(launch);
          return { outcome: WAITED[report.status], result: jsonResult(report) };
        }
        throw err;
      } finally {
        wait.blocked.leave();
      }
    }
  );
}

function interruptLaunchTool(user: User, deploy?: Deploy): McpTool {
  const definition: ToolDefinition = {
    name: "interrupt_launch",
    title: "Interrupt launch",
    description:
      "Interrupts a running launch and the child launches it started, and " +
      "reports it as get_launch does. A launch that already ended is left as it is.",
    inputSchema: {
      type: "object",
      properties: { launchId: LAUNCH_ID_SCHEMA },
      required: ["launchId"],
    },
    outputSchema: REPORT_SCHEMA,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  };

  return launchTool(definition, ["launchId"], async (args) => {
    const launchId = launchIdOf(args);
    const launch = await findLaunch(user, deploy, launchId, "edit");

    let report = await reportOf(launch);
    if (report.status === "running") {
      await interrupt(launchId, "agent");
      report = await reportOf(launch);
    }
    return { outcome: "answered", result: jsonResult(report) };
  });
}

function getLaunchLogsTool(user: User, deploy?: Deploy): McpTool {
  const definition: ToolDefinition = {
    name: "get_launch_logs",
    title: "Get launch logs",
    description:
      "The latest log lines of a launch's nodes, oldest first, while its live " +
      "state lasts.",
    inputSchema: {
      type: "object",
      properties: {
        launchId: LAUNCH_ID_SCHEMA,
        node: { type: "string", description: "Only this node's lines" },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: LOGS_LIMIT.max,
          default: LOGS_LIMIT.default,
          description: "How many of the latest lines to answer",
        },
      },
      required: ["launchId"],
    },
    outputSchema: {
      type: "object",
      properties: {
        launchId: { type: "string" },
        available: {
          type: "boolean",
          description:
            "false once the launch's live state, and its logs, expired",
        },
        lines: {
          type: "array",
          items: {
            type: "object",
            properties: {
              node: { type: "string" },
              level: {
                type: "string",
                enum: ["debug", "info", "warn", "error"],
              },
              message: { type: "string" },
              attempt: { type: "integer" },
              ts: {
                type: "number",
                description: "Milliseconds since the epoch",
              },
            },
            required: ["node", "level", "message"],
          },
        },
        omitted: {
          type: "integer",
          description: "Older lines left out by limit",
        },
        dropped: {
          type: "object",
          description: "Lines each node dropped to stay under its line limit",
          properties: {},
        },
      },
      required: ["launchId", "available", "lines", "omitted"],
    },
    annotations: { ...READ_ONLY },
  };

  return launchTool(definition, ["launchId", "node", "limit"], async (args) => {
    const launchId = launchIdOf(args);
    const node = stringOf(args, "node");
    const limit = integerOf(args, "limit", LOGS_LIMIT);
    await findLaunch(user, deploy, launchId, "view");

    const { available, logs, dropped } = await readLaunchLogs(launchId, node);
    const lines = logs.slice(-limit);
    return {
      outcome: "answered",
      result: jsonResult({
        launchId,
        available,
        lines: lines.map((line) => toPlain(line)),
        omitted: logs.length - lines.length,
        ...(Object.keys(dropped ?? {}).length > 0 && { dropped }),
      }),
    };
  });
}

/**
 * The launch control tools of an endpoint (ADR 0015): on `/mcp` (no
 * `deploy`) they reach every Launch the user may see, on a per-Deploy URL
 * only the user's own Launches of that Deploy. Any other Launch looks
 * missing.
 */
export function launchToolsOf(user: User, deploy?: Deploy): McpTool[] {
  return [
    listLaunchesTool(user, deploy),
    getLaunchTool(user, deploy),
    interruptLaunchTool(user, deploy),
    getLaunchLogsTool(user, deploy),
  ];
}
