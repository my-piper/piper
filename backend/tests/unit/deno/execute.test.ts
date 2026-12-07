import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock("axios", () => ({
  default: {
    post: doubles.post,
    isAxiosError: (e: { isAxiosError?: boolean }) => e?.isAxiosError === true,
  },
}));

import { execute, responseTimeout } from "packages/deno/execute";
import { SandboxUnavailableError } from "types/errors";

function axiosError(status: number, data?: unknown) {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });
}

function run() {
  return execute("function run() {}", "run", {});
}

beforeEach(() => {
  doubles.post.mockReset();
});

describe("Deno request errors", () => {
  it("keeps the message of an invalid request", async () => {
    doubles.post.mockRejectedValue(
      axiosError(400, { error: "script is required" })
    );

    const error = await run().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ message: "script is required" });
    expect(error).not.toHaveProperty("code");
  });

  it("keeps the message and the code of a service fault", async () => {
    doubles.post.mockRejectedValue(
      axiosError(500, { error: "worker exited", code: "EPIPE" })
    );

    const error = await run().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ message: "worker exited", code: "EPIPE" });
  });

  it("sets no code for a service fault without one", async () => {
    doubles.post.mockRejectedValue(axiosError(500, { error: "worker exited" }));

    const error = await run().catch((e: unknown) => e);

    expect(error).toMatchObject({ message: "worker exited" });
    expect(error).not.toHaveProperty("code");
  });

  it.each([
    { name: "no body", data: undefined },
    { name: "an HTML body", data: "<html>Internal Server Error</html>" },
  ])("rethrows a 500 with $name as it came", async ({ data }) => {
    const original = axiosError(500, data);
    doubles.post.mockRejectedValue(original);

    const error = await run().catch((e: unknown) => e);

    expect(error).toBe(original);
  });
});

function networkError(code: string, message = `connect ${code}`) {
  return Object.assign(new Error(message), { isAxiosError: true, code });
}

describe("sandbox unavailable", () => {
  it.each([
    { name: "a refused connection", error: networkError("ECONNREFUSED") },
    { name: "a reset connection", error: networkError("ECONNRESET") },
    {
      name: "a socket hang up",
      error: networkError("ECONNRESET", "socket hang up"),
    },
    { name: "the client timeout", error: networkError("ECONNABORTED") },
    { name: "a replica that is gone", error: networkError("ENOTFOUND") },
    { name: "a 502 from a proxy", error: axiosError(502) },
    {
      name: "a draining replica",
      error: axiosError(503, {
        error: "Sandbox is shutting down",
        code: "SANDBOX_DRAINING",
      }),
    },
    { name: "a 504 from a proxy", error: axiosError(504) },
    {
      name: "a load past the load limit",
      error: axiosError(422, {
        message: "Sandbox not ready: loading the script took longer than 30s",
        code: "SANDBOX_NOT_READY",
      }),
    },
  ])("is $name", async ({ error }) => {
    doubles.post.mockRejectedValue(error);

    const thrown = await run().catch((e: unknown) => e);

    expect(thrown).toBeInstanceOf(SandboxUnavailableError);
  });

  it("keeps the sandbox's message for a load past the load limit", async () => {
    doubles.post.mockRejectedValue(
      axiosError(422, {
        message: "Sandbox not ready: loading the script took longer than 30s",
        code: "SANDBOX_NOT_READY",
      })
    );

    const thrown = await run().catch((e: unknown) => e);

    expect(thrown).toMatchObject({
      message: "Sandbox not ready: loading the script took longer than 30s",
    });
  });

  it.each([
    { name: "a script error", error: axiosError(422, { message: "boom" }) },
    {
      name: "a script timeout",
      error: axiosError(422, {
        message: "Execution timeout",
        code: "TIMEOUT_ERROR",
      }),
    },
    { name: "a service fault", error: axiosError(500, { error: "crashed" }) },
    { name: "an unknown network error", error: networkError("EPROTO") },
  ])("is not $name", async ({ error }) => {
    doubles.post.mockRejectedValue(error);

    const thrown = await run().catch((e: unknown) => e);

    expect(thrown).not.toBeInstanceOf(SandboxUnavailableError);
  });

  it("gives up on a request after the load limit, the script's timeout and a margin", async () => {
    doubles.post.mockResolvedValue({ data: { result: null }, status: 200 });

    await execute("function run() {}", "run", {}, { timeout: 3_000 });

    expect(doubles.post).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      { timeout: 30_000 + 3_000 + 15_000 }
    );
    expect(responseTimeout(undefined)).toBe(30_000 + 5_000 + 15_000);
  });
});
