import { history } from "../../helpers/launch-history";
import { liveState, liveStore } from "../../helpers/live-state";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { logger } = vi.hoisted(() => ({
  logger: { warn: vi.fn() },
}));

vi.mock("app/storage", () => ({ artefact: vi.fn(), bucket: vi.fn() }));
vi.mock("utils/logger", () => ({ createLogger: () => logger }));

const { appendNodeLogs, readLaunchLogs } = await import(
  "packages/nodes/node-logs"
);
const { launchFixture } = await import("../../fixtures/launch");
const { NODE_LOGS } = await import("packages/launches/live-state/keys");

const stored = (level: string) =>
  JSON.stringify({ level, message: "hello", attempt: 0, ts: 1 });

describe("node logs levels", () => {
  beforeEach(async () => {
    history.clear();
    liveStore.clear();
    await liveState.create(
      Object.assign(launchFixture(), { _id: "launch" }),
      []
    );
  });

  it.each([
    { level: "log", expected: "info" },
    { level: "debug", expected: "debug" },
    { level: "info", expected: "info" },
    { level: "warn", expected: "warn" },
    { level: "error", expected: "error" },
  ])("stores a $level line as $expected", async ({ level, expected }) => {
    const entry = { ts: 1, message: "hello", level } as never;

    await appendNodeLogs("launch", "node", 0, [entry]);

    const { lines } = await liveState.logs("launch", "node");
    expect(lines).toEqual([expect.objectContaining({ level: expected })]);
  });

  it.each([
    { level: "log", expected: "info" },
    { level: "warn", expected: "warn" },
  ])("reads a stored $level line as $expected", async ({ level, expected }) => {
    await liveStore.exec([
      {
        op: "rPush",
        key: NODE_LOGS("launch", "echo_node"),
        values: [stored(level)],
      },
    ]);

    const { logs } = await readLaunchLogs("launch");

    expect(logs.map((log) => log.level)).toEqual([expected]);
  });

  it("stores an unknown level as info and warns once", async () => {
    const entry = { ts: 1, message: "hello", level: "trace" } as never;

    await appendNodeLogs("launch", "node", 0, [entry, entry]);

    const { lines } = await liveState.logs("launch", "node");
    expect(lines.map((line: { level: string }) => line.level)).toEqual([
      "info",
      "info",
    ]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("reads the archived Nodes' logs once the live state is gone", async () => {
    liveStore.clear();
    history.seedNode({
      launch: "launch",
      node: "node",
      logs: {
        lines: [{ level: "warn", message: "hello", ts: 1 }],
        dropped: 2,
      },
    });

    const read = await readLaunchLogs("launch");

    expect(read.available).toBe(true);
    expect(read.logs.map(({ node, level }) => ({ node, level }))).toEqual([
      { node: "node", level: "warn" },
    ]);
    expect(read.dropped).toEqual({ node: 2 });
  });

  it("reads one Node's logs alone, dropped lines included", async () => {
    liveStore.clear();
    for (const node of ["one", "two"]) {
      history.seedNode({
        launch: "launch",
        node,
        logs: { lines: [{ level: "info", message: node, ts: 1 }], dropped: 1 },
      });
    }

    const read = await readLaunchLogs("launch", "two");

    expect(read.logs.map(({ message }) => message)).toEqual(["two"]);
    expect(read.dropped).toEqual({ two: 1 });
  });

  it("says the logs are gone when neither live nor archived", async () => {
    liveStore.clear();

    const read = await readLaunchLogs("launch");

    expect(read.available).toBe(false);
  });
});
