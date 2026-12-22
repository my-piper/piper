import { liveStore, spyOnLiveState } from "../../helpers/live-state";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  bucket: { FAILED_BUCKET_NAME: "failed" as string | null },
  launches: { findOne: vi.fn() },
  plan: vi.fn(),
}));

vi.mock("consts/storage", () => ({
  get FAILED_BUCKET_NAME() {
    return doubles.bucket.FAILED_BUCKET_NAME;
  },
}));
vi.mock("app/storage", () => ({}));
vi.mock("app/mongo", () => ({ default: { launches: doubles.launches } }));
vi.mock("app/queues", () => ({
  queues: { launches: { files: { keep: { plan: doubles.plan } } } },
}));

const { planKeepFiles } = await import("packages/launches/keep-files");

function stored(launches: { [id: string]: object }) {
  doubles.launches.findOne.mockImplementation(
    async ({ _id }: { _id: string }) => launches[_id] ?? null
  );
}

beforeEach(() => {
  liveStore.clear();
  doubles.bucket.FAILED_BUCKET_NAME = "failed";
});

describe("planning to keep a Launch's files", () => {
  it("plans it for a failed Launch", async () => {
    stored({ a: { status: "error" } });

    const planned = await planKeepFiles("a");

    expect(planned).toBe(true);
    expect(doubles.plan).toHaveBeenCalledWith({ launch: "a" });
  });

  it("plans nothing while no bucket is set", async () => {
    doubles.bucket.FAILED_BUCKET_NAME = null;
    stored({ a: { status: "error" } });

    const planned = await planKeepFiles("a");

    expect(planned).toBe(false);
    expect(doubles.plan).not.toHaveBeenCalled();
  });

  it.each([
    ["done", { status: "done" }],
    ["stopped by a user", { status: "interrupted", interruptCause: "user" }],
    [
      "stopped with a parent a user stopped",
      {
        status: "interrupted",
        interruptCause: "parent_interrupted",
        parent: "stopped",
      },
    ],
  ])("plans nothing for a Launch that is %s", async (_, launch) => {
    stored({
      a: launch,
      stopped: { status: "interrupted", interruptCause: "user" },
    });

    const planned = await planKeepFiles("a");

    expect(planned).toBe(false);
    expect(doubles.plan).not.toHaveBeenCalled();
  });

  it("plans it for Child Launches at any depth below a failed Launch", async () => {
    stored({
      child: {
        status: "interrupted",
        interruptCause: "parent_failed",
        parent: "top",
      },
      grandchild: {
        status: "interrupted",
        interruptCause: "parent_interrupted",
        parent: "child",
      },
    });

    const planned = [
      await planKeepFiles("child"),
      await planKeepFiles("grandchild"),
    ];

    expect(planned).toEqual([true, true]);
  });

  it("plans nothing for a done Child Launch of a Launch that failed later", async () => {
    stored({ a: { status: "done", parent: "top" } });
    spyOnLiveState("interruptCause").mockResolvedValue("parent_failed");

    const planned = await planKeepFiles("a");

    expect(planned).toBe(false);
  });

  it("asks the live state for the cause of a parent not recorded yet", async () => {
    stored({
      child: { parent: "top" },
      grandchild: {
        status: "interrupted",
        interruptCause: "parent_interrupted",
        parent: "child",
      },
    });
    spyOnLiveState("interruptCause").mockResolvedValue("parent_failed");

    const planned = await planKeepFiles("grandchild");

    expect(planned).toBe(true);
  });
});
