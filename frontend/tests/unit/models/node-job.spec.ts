import { NodeJob } from "src/models/node-job";
import { toInstance } from "src/utils/models";

const CREATED_AT = Date.UTC(2026, 10, 30, 13, 43, 20, 100);
const PROCESSED_AT = Date.UTC(2026, 10, 30, 13, 43, 22, 250);
const FINISHED_AT = Date.UTC(2026, 10, 30, 13, 43, 34, 500);

describe("NodeJob dates", () => {
  it("reads the ISO dates the backend sends as the same instants", () => {
    const plain = {
      createdAt: "2026-11-30T13:43:20.100Z",
      processedAt: "2026-11-30T13:43:22.250Z",
      finishedAt: "2026-11-30T13:43:34.500Z",
    };

    const job = toInstance(plain, NodeJob);

    expect(job.createdAt?.getTime()).toBe(CREATED_AT);
    expect(job.processedAt?.getTime()).toBe(PROCESSED_AT);
    expect(job.finishedAt?.getTime()).toBe(FINISHED_AT);
  });

  it("reads a zone-less date of an answer cached before as UTC", () => {
    const plain = { createdAt: "2026-11-30 13:43:20" };

    const job = toInstance(plain, NodeJob);

    expect(job.createdAt?.getTime()).toBe(Date.UTC(2026, 10, 30, 13, 43, 20));
  });

  it("has no times for a job that has not run yet", () => {
    const plain = { createdAt: "2026-11-30T13:43:20.100Z" };

    const job = toInstance(plain, NodeJob);

    expect(job.processedAt).toBeNull();
    expect(job.finishedAt).toBeNull();
  });
});
