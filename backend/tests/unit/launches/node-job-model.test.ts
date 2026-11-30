import { BullJob } from "api/launches/nodes/models/bull-job";
import { NodeJob } from "api/launches/nodes/models/node-job";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { beforeEach, describe, expect, it, vi } from "vitest";

const CREATED_AT = Date.UTC(2026, 10, 30, 13, 43, 20);
const PROCESSED_AT = Date.UTC(2026, 10, 30, 13, 43, 22);
const FINISHED_AT = Date.UTC(2026, 10, 30, 13, 43, 34);

beforeEach(() => {
  // A process outside UTC, where a local-time format would shift the dates.
  vi.stubEnv("TZ", "Europe/Berlin");
});

describe("NodeJob dates", () => {
  it("answers the Bull job times as ISO 8601 in UTC", () => {
    const bullJob = toInstance(
      {
        id: 7,
        opts: { attempts: 3 },
        attemptsMade: 1,
        timestamp: CREATED_AT,
        processedOn: PROCESSED_AT,
        finishedOn: FINISHED_AT,
      },
      BullJob
    );

    const body = JSON.parse(JSON.stringify(toPlain(new NodeJob(bullJob))));

    expect(body).toMatchObject({
      createdAt: "2026-11-30T13:43:20.000Z",
      processedAt: "2026-11-30T13:43:22.000Z",
      finishedAt: "2026-11-30T13:43:34.000Z",
    });
  });

  it("answers no times for a job that has not run yet", () => {
    const bullJob = toInstance(
      { id: 7, opts: { attempts: 3 }, attemptsMade: 0, timestamp: CREATED_AT },
      BullJob
    );

    const body = JSON.parse(JSON.stringify(toPlain(new NodeJob(bullJob))));

    expect(body.processedAt).toBeNull();
    expect(body.finishedAt).toBeNull();
  });
});
