import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({ send: vi.fn() }));

vi.unmock("app/s3");
vi.mock("app/sentry", () => ({ default: { captureException: vi.fn() } }));
vi.mock("@aws-sdk/client-s3", async (original) => ({
  ...(await original<typeof import("@aws-sdk/client-s3")>()),
  S3Client: class {
    send = doubles.send;
  },
}));

const { copy } = await import("app/s3");
const { CopyObjectCommand } = await import("@aws-sdk/client-s3");

const failure = (httpStatusCode: number) =>
  Object.assign(new Error("S3"), { $metadata: { httpStatusCode } });

// the copy fails with `copyStatus`; the source answers `sourceStatus`
function answers(copyStatus: number, sourceStatus: number) {
  doubles.send.mockImplementation(async (command: object) => {
    const status =
      command instanceof CopyObjectCommand ? copyStatus : sourceStatus;
    if (status !== 200) {
      throw failure(status);
    }
    return { $metadata: { httpStatusCode: status } };
  });
}

beforeEach(() => {
  doubles.send.mockReset();
});

describe("copying an object", () => {
  it("names the source percent-encoded", async () => {
    answers(200, 200);

    const copied = await copy("a b/ü.png", "a b/ü.png", "outputs", "failed");

    expect(copied).toBe(true);
    expect(doubles.send.mock.calls[0][0].input).toMatchObject({
      Bucket: "failed",
      CopySource: "outputs/a%20b/%C3%BC.png",
      Key: "a b/ü.png",
    });
  });

  it.each([400, 404])(
    "answers false when the store says %i and the source is gone",
    async (status) => {
      answers(status, 404);

      const copied = await copy("a.png", "a.png", "outputs", "failed");

      expect(copied).toBe(false);
    }
  );

  it("throws when the source is there, as with a missing target bucket", async () => {
    answers(404, 200);

    const copying = copy("a.png", "a.png", "outputs", "failed");

    await expect(copying).rejects.toThrow("Can't copy file");
  });
});
