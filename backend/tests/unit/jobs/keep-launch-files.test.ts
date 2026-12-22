import { runJob } from "../../helpers/job-boundaries";
import { beforeAll, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({ keepLaunchFiles: vi.fn() }));

vi.mock("packages/launches/keep-files", () => ({
  keepLaunchFiles: doubles.keepLaunchFiles,
}));

beforeAll(async () => {
  // bound as worker.ts binds it
  const { queues } = await import("app/queues");
  const { keepLaunchFilesJob } = await import("jobs/keep-launch-files");
  queues.launches.files.keep.process(keepLaunchFilesJob);
});

describe("the keep_launch_files job", () => {
  it("keeps the files of its Launch", async () => {
    doubles.keepLaunchFiles.mockResolvedValue({ kept: 2, gone: 1 });

    await runJob("keep_launch_files", { launch: "a" });

    expect(doubles.keepLaunchFiles).toHaveBeenCalledWith("a");
  });

  it("fails, to run again, when a file can't be copied", async () => {
    doubles.keepLaunchFiles.mockRejectedValue(new Error("Can't copy file"));

    const running = runJob("keep_launch_files", { launch: "a" });

    await expect(running).rejects.toThrow("Can't copy file");
  });
});
