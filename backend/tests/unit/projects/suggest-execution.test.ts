import { NodeExecution } from "enums/node-execution";
import { NodeCalls, suggestExecution } from "packages/projects/suggestions";
import { describe, expect, it, vi } from "vitest";

vi.mock("app/clickhouse", () => ({ default: {} }));
vi.mock("app/mongo", () => ({ default: {} }));
vi.mock("packages/access", () => ({ loadProject: vi.fn() }));
vi.mock("packages/nodes/deploy-node", () => ({ isDeployNode: vi.fn() }));
vi.mock("packages/settings/launch-settings", () => ({
  loadLaunchSettings: vi.fn(),
}));

const { rapid, regular, deferred, protracted } = NodeExecution;

const calls = (overrides: Partial<NodeCalls>): NodeCalls => ({
  calls: 200,
  succeeded: 200,
  timeouts: 0,
  p95DurationMs: 1_000,
  maxDurationMs: 1_000,
  ...overrides,
});

describe("suggestExecution", () => {
  it.each([
    { current: rapid, suggested: regular },
    { current: regular, suggested: deferred },
    { current: deferred, suggested: protracted },
  ])(
    "suggests $suggested for a $current node that times out",
    ({ current, suggested }) => {
      const result = suggestExecution(
        current,
        calls({ succeeded: 198, timeouts: 2 })
      );

      expect(result).toEqual({ suggested, reason: "timeouts" });
    }
  );

  it.each([
    { case: "one timeout", timeouts: 1, total: 10 },
    { case: "under 1% of the calls", timeouts: 2, total: 201 },
  ])("ignores $case", ({ timeouts, total }) => {
    const result = suggestExecution(
      rapid,
      calls({ calls: total, succeeded: total - timeouts, timeouts })
    );

    expect(result).toBeNull();
  });

  it.each([
    { succeeded: 20, p95DurationMs: 2_400, reason: "near_limit" },
    { succeeded: 19, p95DurationMs: 2_400, reason: undefined },
    { succeeded: 20, p95DurationMs: 2_399, reason: undefined },
  ])(
    "judges $succeeded rapid calls with a p95 of $p95DurationMs ms",
    ({ succeeded, p95DurationMs, reason }) => {
      const result = suggestExecution(
        rapid,
        calls({ calls: succeeded, succeeded, p95DurationMs })
      );

      expect(result?.reason).toBe(reason);
    }
  );

  it.each([
    { current: protracted, maxDurationMs: 10_000, suggested: regular },
    { current: protracted, maxDurationMs: 10_001, suggested: deferred },
    { current: protracted, maxDurationMs: 30_001, suggested: undefined },
    { current: deferred, maxDurationMs: 10_000, suggested: regular },
    { current: deferred, maxDurationMs: 10_001, suggested: undefined },
    { current: regular, maxDurationMs: 10, suggested: undefined },
  ])(
    "suggests $suggested for $current calls of at most $maxDurationMs ms",
    ({ current, maxDurationMs, suggested }) => {
      const result = suggestExecution(current, calls({ maxDurationMs }));

      expect(result?.suggested).toBe(suggested);
    }
  );

  it.each([
    { case: "fewer than 100 successful calls", succeeded: 99, timeouts: 0 },
    { case: "a timeout", succeeded: 199, timeouts: 1 },
  ])("suggests no faster type after $case", ({ succeeded, timeouts }) => {
    const result = suggestExecution(protracted, calls({ succeeded, timeouts }));

    expect(result).toBeNull();
  });

  it("has nothing slower than protracted", () => {
    const result = suggestExecution(
      protracted,
      calls({ succeeded: 100, timeouts: 100, p95DurationMs: 300_000 })
    );

    expect(result).toBeNull();
  });
});
