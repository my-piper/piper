import { liveState, liveStore } from "../../helpers/live-state";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { ConflictError, NotFoundError } from "types/errors";
import { User } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  launches: { findOne: vi.fn(), deleteOne: vi.fn() },
  launchArtefacts: { deleteMany: vi.fn() },
  launchNodes: { deleteMany: vi.fn() },
  projects: { findOne: vi.fn() },
}));

vi.mock("app/mongo", () => ({
  default: {
    launches: doubles.launches,
    launchArtefacts: doubles.launchArtefacts,
    launchNodes: doubles.launchNodes,
    projects: doubles.projects,
  },
}));

const { deleteLaunch } = await import("packages/launches/delete-launch");

const LAUNCHER = new User({ _id: "launcher-user" });

beforeEach(() => {
  liveStore.clear();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  doubles.launches.findOne.mockResolvedValue({
    _id: "launch-1",
    launchedBy: { _id: "launcher-user" },
  });
  doubles.launches.deleteOne.mockResolvedValue({ deletedCount: 1 });
  doubles.launchNodes.deleteMany.mockResolvedValue({ deletedCount: 0 });
  doubles.projects.findOne.mockResolvedValue(null);
});

describe("deleting a Launch", () => {
  it("deletes the Launch, its artefacts and its archived Nodes for its launcher", async () => {
    await deleteLaunch(LAUNCHER, "launch-1");

    expect(doubles.launches.deleteOne).toHaveBeenCalledWith({
      _id: "launch-1",
    });
    expect(doubles.launchArtefacts.deleteMany).toHaveBeenCalledWith({
      launch: "launch-1",
    });
    expect(doubles.launchNodes.deleteMany).toHaveBeenCalledWith({
      launch: "launch-1",
    });
  });

  it("hides the Launch from other users before deleting anything", async () => {
    const other = new User({ _id: "other-user" });

    const deleting = deleteLaunch(other, "launch-1");

    await expect(deleting).rejects.toBeInstanceOf(NotFoundError);
    expect(doubles.launches.deleteOne).not.toHaveBeenCalled();
  });

  it("answers not found when the Launch went meanwhile", async () => {
    doubles.launches.deleteOne.mockResolvedValue({ deletedCount: 0 });

    const deleting = deleteLaunch(LAUNCHER, "launch-1");

    await expect(deleting).rejects.toBeInstanceOf(NotFoundError);
  });

  it("keeps the Launch to delete again when its dependents can't be deleted", async () => {
    doubles.launchNodes.deleteMany.mockRejectedValue(new Error("mongo down"));

    const deleting = deleteLaunch(LAUNCHER, "launch-1");

    await expect(deleting).rejects.toThrow("mongo down");
    expect(doubles.launches.deleteOne).not.toHaveBeenCalled();
  });

  it("refuses to delete a running Launch", async () => {
    await liveState.create(
      Object.assign(launchFixture(), { _id: "launch-1" }),
      []
    );
    await liveState.beat("launch-1");

    const deleting = deleteLaunch(LAUNCHER, "launch-1");

    await expect(deleting).rejects.toBeInstanceOf(ConflictError);
    expect(doubles.launches.deleteOne).not.toHaveBeenCalled();
  });

  it("deletes an ended Launch whose live state is still there", async () => {
    await liveState.create(
      Object.assign(launchFixture(), { _id: "launch-1" }),
      []
    );
    await liveState.markRunRecorded("launch-1", "done");

    await deleteLaunch(LAUNCHER, "launch-1");

    expect(doubles.launches.deleteOne).toHaveBeenCalledOnce();
  });
});
