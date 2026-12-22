import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  archiveLaunch: vi.fn(),
  planArchive: vi.fn(),
  planKeepFiles: vi.fn(),
}));

vi.mock("packages/launches/abandon-launch", () => ({ abandonLaunch: vi.fn() }));
vi.mock("packages/launches/archive-launch", () => ({
  archiveLaunch: doubles.archiveLaunch,
  planArchive: doubles.planArchive,
}));
vi.mock("packages/launches/keep-files", () => ({
  planKeepFiles: doubles.planKeepFiles,
}));

const { archiveLaunchJob } = await import("jobs/archive-launch");

beforeEach(() => {
  doubles.planKeepFiles.mockResolvedValue(true);
});

describe("the archive_launch job", () => {
  it("plans to keep the files once the Launch is fully archived", async () => {
    doubles.archiveLaunch.mockResolvedValue("archived");

    await archiveLaunchJob({ launch: "a" });

    expect(doubles.planKeepFiles).toHaveBeenCalledWith("a");
  });

  it.each(["running", "gone"])("does not while it is %s", async (result) => {
    doubles.archiveLaunch.mockResolvedValue(result);

    await archiveLaunchJob({ launch: "a" });

    expect(doubles.planKeepFiles).not.toHaveBeenCalled();
  });

  it("fails, to run again, when the plan fails", async () => {
    doubles.archiveLaunch.mockResolvedValue("archived");
    doubles.planKeepFiles.mockRejectedValue(new Error("queue is down"));

    const archiving = archiveLaunchJob({ launch: "a" });

    await expect(archiving).rejects.toThrow("queue is down");
  });
});
