import { beforeEach, describe, expect, it, vi } from "vitest";

const connectMongo = vi.fn();
const captureException = vi.fn();
const flush = vi.fn(async () => true);

vi.mock("app/mongo", () => ({ connectMongo, mongo: {} }));
vi.mock("app/sentry", () => ({ default: { captureException, flush } }));

const { requireMongo } = await import("packages/health/mongo");

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never;
let exit: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  exit = vi.fn();
  vi.spyOn(process, "exit").mockImplementation(exit as never);
});

describe("requireMongo", () => {
  it("returns once the first connect succeeds", async () => {
    connectMongo.mockResolvedValue(undefined);

    await requireMongo(logger);

    expect(connectMongo).toHaveBeenCalledOnce();
    expect(exit).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
  });

  it("reports the failed first connect and exits 1", async () => {
    const error = new Error("connection <monitor> to mongo closed");
    connectMongo.mockRejectedValue(error);

    await requireMongo(logger);

    expect(captureException).toHaveBeenCalledWith(error);
    expect(flush).toHaveBeenCalledBefore(exit);
    expect(exit).toHaveBeenCalledWith(1);
  });
});
