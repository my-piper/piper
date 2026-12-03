import { STATS_PERIODS } from "models/project-stats";
import {
  executionsFilter,
  hourly,
  periodFilter,
  periodParams,
} from "packages/projects/period";
import { describe, expect, it } from "vitest";

describe("stats period", () => {
  it.each([
    { period: "24h", span: 24, isHourly: true },
    { period: "3d", span: 3, isHourly: false },
    { period: "7d", span: 7, isHourly: false },
    { period: "30d", span: 30, isHourly: false },
    { period: "90d", span: 90, isHourly: false },
  ] as const)("reads $period as $span slots", ({ period, span, isHourly }) => {
    const params = periodParams(period);

    expect(params).toEqual({ span });
    expect(hourly(period)).toBe(isHourly);
  });

  it("knows every offered period", () => {
    const spans = STATS_PERIODS.map((period) => periodParams(period).span);

    expect(spans.every((span) => Number.isInteger(span) && span > 0)).toBe(
      true
    );
  });

  it("starts 24 hours at the hour 23 hours before the current one", () => {
    const filter = periodFilter("24h");

    expect(filter).toBe(
      "launchedAt >= toStartOfHour(now()) - toIntervalHour({span: UInt16} - 1)"
    );
  });

  it("starts a period of days at the midnight of its first day", () => {
    const filter = periodFilter("3d", "startedAt");

    expect(filter).toBe(
      "startedAt >= toDateTime(today() - ({span: UInt16} - 1))"
    );
  });

  it("counts node executions over the same hours for 24 hours", () => {
    const filter = executionsFilter("24h");

    expect(filter).toBe(periodFilter("24h", "startedAt"));
  });

  it("counts node executions over N times 24 hours for days", () => {
    const filter = executionsFilter("7d");

    expect(filter).toBe("startedAt > now() - toIntervalDay({span: UInt16})");
  });
});
