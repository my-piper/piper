import {
  browserConnected,
  MISSED_TICKS,
  queuesRunning,
  runChecks,
  socketsAdapter,
  Ticks,
} from "packages/health";
import { describe, expect, it } from "vitest";

const MINUTE = 60_000;

function clock(start = 0) {
  const time = { now: start };
  return { time, now: () => time.now };
}

describe("queuesRunning", () => {
  it.each([
    { running: [true, true], status: "ok" },
    { running: [true, false], status: "fail" },
    { running: [], status: "ok" },
  ])(
    "answers $status for queues running $running",
    async ({ running, status }) => {
      const queues = running.map((value) => ({ isRunning: () => value }));

      const report = await runChecks([queuesRunning(() => queues)]);

      expect(report.checks.queues).toBe(status);
    }
  );
});

describe("browserConnected", () => {
  it.each([
    { browser: undefined, status: "fail" },
    { browser: { connected: false }, status: "fail" },
    { browser: { connected: true }, status: "ok" },
  ])("answers $status for browser $browser", async ({ browser, status }) => {
    const report = await runChecks([browserConnected(() => browser)]);

    expect(report.checks.browser).toBe(status);
  });
});

describe("socketsAdapter", () => {
  it.each([
    { serverCount: () => Promise.resolve(2), status: "ok" },
    { serverCount: () => Promise.reject(new Error("closed")), status: "fail" },
  ])(
    "answers $status when the adapter answers so",
    async ({ serverCount, status }) => {
      const io = { of: () => ({ adapter: { serverCount } }) };

      const report = await runChecks([socketsAdapter(io)]);

      expect(report.checks.io_redis).toBe(status);
    }
  );
});

describe("Ticks", () => {
  it("is alive right after registering", async () => {
    const { now } = clock();
    const ticks = new Ticks(now);
    ticks.register("clean_launches", 5 * MINUTE);

    const report = await runChecks([ticks.check]);

    expect(report.checks.ticks).toBe("ok");
  });

  it("stays alive while a task finishes within the missed ticks", async () => {
    const { time, now } = clock();
    const ticks = new Ticks(now);
    ticks.register("clean_launches", 5 * MINUTE);
    time.now = 14 * MINUTE;
    ticks.tick("clean_launches");
    time.now = 14 * MINUTE + MISSED_TICKS * 5 * MINUTE;

    const report = await runChecks([ticks.check]);

    expect(report.checks.ticks).toBe("ok");
  });

  it("fails once one task has missed its ticks", async () => {
    const { time, now } = clock();
    const ticks = new Ticks(now);
    ticks.register("clean_launches", 5 * MINUTE);
    ticks.register("check_packages_updates", 5 * MINUTE);
    time.now = 10 * MINUTE;
    ticks.tick("clean_launches");
    time.now = MISSED_TICKS * 5 * MINUTE + 1;

    const report = await runChecks([ticks.check]);

    expect(report.checks.ticks).toBe("fail");
  });

  it("ignores a tick of a task it does not know", async () => {
    const { now } = clock();
    const ticks = new Ticks(now);

    ticks.tick("unknown");
    const report = await runChecks([ticks.check]);

    expect(report.checks.ticks).toBe("ok");
  });
});
