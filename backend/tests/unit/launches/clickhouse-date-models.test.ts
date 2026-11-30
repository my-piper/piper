import { toInstance, toPlain } from "core-kit/packages/transform";
import { NodeExecutionRecord } from "models/node-execution-record";
import { NodeRun } from "models/node-run";
import { PipelineErrorRecord } from "models/pipeline-error-record";
import { PipelineFinishedMetric } from "models/pipeline-finished-metric";
import { PipelineMessage } from "models/pipeline-message";
import { PipelineOutputMetric } from "models/pipeline-output-metric";
import { beforeEach, describe, expect, it, vi } from "vitest";

const AT = new Date(Date.UTC(2026, 10, 30, 13, 43, 34, 500));
const AT_SECOND = new Date(Date.UTC(2026, 10, 30, 13, 43, 34));

// Each model sent to a Kafka stream and read back from ClickHouse, with the
// form its column takes: DateTime64(3) keeps milliseconds, DateTime refuses them.
const CASES = [
  { model: NodeRun, field: "startedAt", written: "2026-11-30 13:43:34.500" },
  {
    model: NodeExecutionRecord,
    field: "startedAt",
    written: "2026-11-30 13:43:34.500",
  },
  {
    model: NodeExecutionRecord,
    field: "finishedAt",
    written: "2026-11-30 13:43:34.500",
  },
  {
    model: PipelineErrorRecord,
    field: "occurredAt",
    written: "2026-11-30 13:43:34",
  },
  {
    model: PipelineFinishedMetric,
    field: "finishedAt",
    written: "2026-11-30 13:43:34",
  },
  {
    model: PipelineOutputMetric,
    field: "filledAt",
    written: "2026-11-30 13:43:34",
  },
  {
    model: PipelineMessage,
    field: "createdAt",
    written: "2026-11-30 13:43:34",
  },
] as const;

beforeEach(() => {
  // A process outside UTC, where a local-time reading would shift the dates.
  vi.stubEnv("TZ", "Europe/Berlin");
});

describe.each(CASES)("$model.name.$field", ({ model, field, written }) => {
  it("writes the ClickHouse form in UTC for the Kafka stream", () => {
    const instance = toInstance({}, model as new () => object);
    Object.assign(instance, { [field]: AT });

    const plain = toPlain(instance) as Record<string, unknown>;

    expect(plain[field]).toBe(written);
  });

  it("reads a ClickHouse date as UTC", () => {
    const row = { [field]: written };

    const instance = toInstance(row, model as new () => object) as Record<
      string,
      Date
    >;

    expect(instance[field].getTime()).toBe(
      (written.includes(".") ? AT : AT_SECOND).getTime()
    );
  });
});
