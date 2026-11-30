import { LaunchRun } from "src/models/launch-run";
import { toInstance } from "src/utils/models";

const FINISHED_AT = Date.UTC(2026, 10, 30, 13, 43, 34, 500);

describe("LaunchRun finishedAt", () => {
  it("reads the ISO date the backend sends as the same instant", () => {
    const plain = { finishedAt: "2026-11-30T13:43:34.500Z" };

    const run = toInstance(plain, LaunchRun);

    expect(run.finishedAt.getTime()).toBe(FINISHED_AT);
  });

  it("reads a zone-less date of an answer cached before as UTC", () => {
    const plain = { finishedAt: "2026-11-30 13:43:34.500" };

    const run = toInstance(plain, LaunchRun);

    expect(run.finishedAt.getTime()).toBe(FINISHED_AT);
  });
});
