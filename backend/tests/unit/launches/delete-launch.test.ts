import { history } from "../../helpers/launch-history";
import { liveState, liveStore } from "../../helpers/live-state";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { ConflictError, NotFoundError } from "types/errors";
import { User } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  launchArtefacts: { deleteMany: vi.fn() },
  projects: { findOne: vi.fn() },
}));

vi.mock("app/mongo", () => ({
  default: {
    launchArtefacts: doubles.launchArtefacts,
    projects: doubles.projects,
  },
}));

const { deleteLaunch } = await import("packages/launches/delete-launch");

const LAUNCHER = new User({ _id: "launcher-user" });

beforeEach(() => {
  liveStore.clear();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  history.clear();
  history.seed({ _id: "launch-1", launchedBy: { _id: "launcher-user" } });
  history.seedNode({ launch: "launch-1", node: "a" });
  doubles.launchArtefacts.deleteMany.mockResolvedValue({ deletedCount: 0 });
  doubles.projects.findOne.mockResolvedValue(null);
});

describe("deleting a Launch", () => {
  it("deletes the Launch, its artefacts and its archived Nodes for its launcher", async () => {
    await deleteLaunch(LAUNCHER, "launch-1");

    expect(history.stored()).toEqual([]);
    expect(doubles.launchArtefacts.deleteMany).toHaveBeenCalledWith({
      launch: "launch-1",
    });
    expect(await history.readNodes("launch-1")).toEqual([]);
  });

  it("hides the Launch from other users before deleting anything", async () => {
    const other = new User({ _id: "other-user" });

    const deleting = deleteLaunch(other, "launch-1");

    await expect(deleting).rejects.toBeInstanceOf(NotFoundError);
    expect(history.stored()).toHaveLength(1);
  });

  it("answers not found when the Launch went meanwhile", async () => {
    doubles.launchArtefacts.deleteMany.mockImplementation(async () => {
      await history.remove(["launch-1"]);
    });

    const deleting = deleteLaunch(LAUNCHER, "launch-1");

    await expect(deleting).rejects.toBeInstanceOf(NotFoundError);
  });

  it("keeps the Launch to delete again when its dependents can't be deleted", async () => {
    doubles.launchArtefacts.deleteMany.mockRejectedValue(
      new Error("mongo down")
    );

    const deleting = deleteLaunch(LAUNCHER, "launch-1");

    await expect(deleting).rejects.toThrow("mongo down");
    expect(history.stored()).toHaveLength(1);
  });

  it("refuses to delete a running Launch", async () => {
    await liveState.create(
      Object.assign(launchFixture(), { _id: "launch-1" }),
      []
    );
    await liveState.beat("launch-1");

    const deleting = deleteLaunch(LAUNCHER, "launch-1");

    await expect(deleting).rejects.toBeInstanceOf(ConflictError);
    expect(history.stored()).toHaveLength(1);
  });

  it("deletes an ended Launch whose live state is still there", async () => {
    await liveState.create(
      Object.assign(launchFixture(), { _id: "launch-1" }),
      []
    );
    await liveState.markRunRecorded("launch-1", "done");

    await deleteLaunch(LAUNCHER, "launch-1");

    expect(history.stored()).toEqual([]);
  });
});
